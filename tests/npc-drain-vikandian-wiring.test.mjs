// tests/npc-drain-vikandian-wiring.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { executeNpcSelfCandidate, drainCandidates } from '../scripts/dungeon-combat.mjs';
import { validateDrainTable, setDrainTable } from '../scripts/npc-drain.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';

// #2847: Vikandian's Drink Blood through the real candidate builder, dispatcher and executor, against the real pf2e
// 8.7.2 item and the shipped table: a fangs hit makes it offerable, drinking drains the victim and grants panache.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const SLICE = load('tests/fixtures/npc-drain-slice.json').entries;
const TABLE = validateDrainTable(load('data/npc-drain-abilities.json')).entries;
const PANACHE = 'Compendium.pf2e.feat-effects.Item.uBJsxCzNhje8m8jj';

let degree;
beforeEach(() => {
  installGlobals();
  setDrainTable(TABLE);
  degree = 2;
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.total = Number(this.formula) || 9; return this; }
    async toMessage() {}
  };
  globalThis.fromUuid = vi.fn(async (uuid) => (uuid === PANACHE
    ? { slug: 'effect-panache', name: 'Effect: Panache', toObject: () => ({ _id: 'p1', name: 'Effect: Panache', type: 'effect', system: { slug: 'effect-panache', rules: [], duration: { unit: 'encounter', value: -1, expiry: null } }, flags: {} }) }
    : null));
});
afterEach(() => setDrainTable(null));

function actorOf(id, { type = 'npc', hp = 10, max = 20, temp = 0, conds = {}, effects = [] } = {}) {
  const store = new Map(Object.entries(conds).map(([slug, value]) => [slug, { slug, value, system: {} }]));
  const actor = {
    id, uuid: `Actor.${id}`, type, flags: {}, items: [], itemTypes: { action: [], effect: effects, melee: [] },
    system: { attributes: { hp: { value: hp, max, temp } }, traits: { value: [] } },
    get conditions() { return [...store.values()]; },
    getCondition: (slug) => store.get(slug) ?? null,
    increaseCondition: vi.fn(async (slug, { value = 1 } = {}) => {
      const c = store.get(slug) ?? { slug, value: 0, system: {}, setFlag: async () => {} };
      c.value += value; store.set(slug, c); return c;
    }),
    applyDamage: vi.fn(async ({ damage }) => {
      const amount = typeof damage === 'object' ? damage.total : damage;
      const h = actor.system.attributes.hp;
      h.value = Math.max(0, Math.min(h.max, h.value - amount));
    }),
    update: vi.fn(async (changes) => {
      if ('system.attributes.hp.temp' in changes) actor.system.attributes.hp.temp = changes['system.attributes.hp.temp'];
    }),
    getRollData: () => ({}),
    createEmbeddedDocuments: vi.fn(async (_t, docs) => { actor.itemTypes.effect.push(...docs.map((d) => ({ ...d, slug: d.system?.slug }))); return []; }),
    saves: { fortitude: { dc: { value: 22 } } },
    skills: { athletics: { roll: vi.fn(async () => ({ degreeOfSuccess: degree, total: 25 })) } },
  };
  return actor;
}

function vikandian(over = {}) {
  const f = SLICE.find((e) => e.actor === 'Vikandian' && e.name === 'Drink Blood');
  const item = structuredClone(f.item);
  return {
    ...item, id: 'drink', uuid: 'Actor.c1.Item.drink', slug: null, system: { ...item.system },
    toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }), ...over,
  };
}

const FANGS_HIT = { type: 'strike', strike: { hit: true, limb: 'fangs', targetId: 'v1' } };
function world(item, { npcActor = {}, lastAction = FANGS_HIT, victim = {} } = {}) {
  const actor = actorOf('c1', npcActor);
  actor.items = [item];
  actor.itemTypes.action = [item];
  const v = { id: 'v1', name: 'v1', isDefeated: false, actor: actorOf('v1', { type: 'character', hp: 30, max: 30, ...victim }), token: { x: 100, y: 0, width: 1, height: 1, disposition: 1, setFlag: vi.fn(async () => {}), getFlag: () => undefined } };
  const npc = { id: 'c1', name: 'c1', isDefeated: false, actor, token: { x: 0, y: 0, width: 1, height: 1, disposition: -1 } };
  const flags = { agentTurnState: { combatantId: 'c1', round: 2, turn: 0, mapIncrement: 0, actionsRemaining: 3, lastAction } };
  const combat = { round: 2, turn: 0, scene: { grid: { size: 100, distance: 5 } }, combatants: [npc, v], getFlag: (_m, k) => flags[k] };
  combat.turns = combat.combatants;
  return { combat, npc, actor, victim: v };
}

describe("Vikandian's Drink Blood through the real dispatcher (#2847)", () => {
  it('is offered after a successful fangs Strike and targets that Strike\'s victim', async () => {
    const item = vikandian();
    const w = world(item);
    const out = await drainCandidates(w.combat, w.npc, item);
    expect(out.map((o) => o.target.id)).toEqual(['v1']);
    expect(out[0].entry.grantsEffect).toBe(PANACHE);
  });
  it('is not offered with no prior fangs Strike, after a miss, another limb or a stride', async () => {
    const item = vikandian();
    for (const lastAction of [null, { type: 'strike', strike: { hit: false, limb: 'fangs', targetId: 'v1' } }, { type: 'strike', strike: { hit: true, limb: 'claw', targetId: 'v1' } }, { type: 'stride' }]) {
      const w = world(item, { lastAction });
      expect(await drainCandidates(w.combat, w.npc, item), JSON.stringify(lastAction)).toEqual([]);
    }
  });
  it('drinking drains the victim, heals 10 (the excess as temporary HP) and grants Effect: Panache to Vikandian', async () => {
    const item = vikandian();
    const w = world(item, { npcActor: { hp: 25, max: 30 } });
    const result = await executeNpcSelfCandidate(w.combat, w.npc, { type: 'npcSelf', family: 'drain', itemId: item.id, targetId: 'v1' });
    expect(result).toMatchObject({ performed: true });
    expect(w.victim.actor.getCondition('drained').value).toBe(1);
    expect(w.actor.system.attributes.hp).toMatchObject({ value: 30, temp: 5 });
    expect(w.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(w.actor.itemTypes.effect.map((e) => e.slug)).toEqual(['effect-panache']);
    expect(w.victim.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it('a failed Athletics check grants no panache and drains nothing', async () => {
    degree = 1;
    const item = vikandian();
    const w = world(item);
    const result = await executeNpcSelfCandidate(w.combat, w.npc, { type: 'npcSelf', family: 'drain', itemId: item.id, targetId: 'v1' });
    expect(result).toMatchObject({ performed: true, tone: 'failure' });
    expect(w.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(w.victim.actor.getCondition('drained')).toBeNull();
  });
  it('an already-Drained victim: +1, no HP, and still panache; a user with panache gets no second copy', async () => {
    const item = vikandian();
    let w = world(item, { npcActor: { hp: 10, max: 30 }, victim: { conds: { drained: 1 } } });
    await executeNpcSelfCandidate(w.combat, w.npc, { type: 'npcSelf', family: 'drain', itemId: item.id, targetId: 'v1' });
    expect(w.victim.actor.getCondition('drained').value).toBe(2);
    expect(w.actor.system.attributes.hp.value).toBe(10);
    expect(w.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    w = world(item, { npcActor: { effects: [{ slug: 'effect-panache' }] } });
    await executeNpcSelfCandidate(w.combat, w.npc, { type: 'npcSelf', family: 'drain', itemId: item.id, targetId: 'v1' });
    expect(w.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});
