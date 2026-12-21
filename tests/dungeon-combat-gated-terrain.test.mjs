import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { computeNpcSelfEntries, executeNpcSelfCandidate, gatedSelfCandidate, terrainKindsAround } from '../scripts/dungeon-combat.mjs';
import { validateGatedTable, setGatedTable } from '../scripts/npc-gated-self.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';

// #1744 Task 3: Rebuild (terrain gate), Wallow (terrain/room-tag amounts, temp HP, one persistent flat check) and
// Jury-Rig (temp HP effect plus its 1 hour immunity), against the real pf2e 8.7.2 items and effects.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const SLICE = load('tests/fixtures/npc-gated-self-slice.json');
const TABLE = validateGatedTable(load('data/npc-gated-self-abilities.json')).entries;
const MOD = 'pf2e-dungeon-crawl';
const WALLOW_FX = 'Compendium.pf2e.bestiary-effects.Item.x95cRqu4JjgCO0xQ';
const JURY_FX = 'Compendium.pf2e.bestiary-effects.Item.WYJdjmvfm8J6sG6g';
const effectDoc = (id) => {
  const e = SLICE.effects[id];
  return { slug: `effect-${id}`, name: e.name, toObject() { return { _id: 'orig', name: e.name, type: 'effect', system: { rules: structuredClone(e.rules), duration: { ...e.duration }, ...(e.badge ? { badge: { ...e.badge } } : {}) } }; } };
};

let docs;
let totals; // formula -> roll total
beforeEach(() => {
  installGlobals();
  setGatedTable(TABLE);
  totals = { '1': 1, '8d6': 28, '1d8': 5, '2d8': 11, '1d20': 15 };
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.total = totals[this.formula] ?? 4; return this; }
    async toMessage() {}
  };
  docs = { [WALLOW_FX]: effectDoc('x95cRqu4JjgCO0xQ'), [JURY_FX]: effectDoc('WYJdjmvfm8J6sG6g') };
  globalThis.fromUuid = vi.fn(async (uuid) => docs[uuid] ?? null);
});
afterEach(() => { setGatedTable(null); vi.restoreAllMocks(); });

let nextId = 0;
function realItem(name, actor) {
  const f = SLICE.entries.find((e) => e.name === name && e.actors.includes(actor));
  const id = `item${nextId++}`;
  return {
    ...structuredClone(f.item), id, uuid: `Actor.c1.Item.${id}`, slug: null,
    toMessage: vi.fn(async () => {}),
    update: vi.fn(async function (changes) { if ('system.frequency.value' in changes) this.system.frequency.value = changes['system.frequency.value']; }),
    getOriginData: () => ({ rollOptions: [] }),
  };
}

/** A Region of terrain `kind` covering the grid `cells` ([gx, gy]); the grid is 100 px. */
const region = (kind, cells, extra = {}) => ({
  behaviors: [{ type: `${MOD}.terrain`, system: { kind }, ...extra }],
  testPoint: ({ x, y }) => cells.some(([gx, gy]) => Math.floor(x / 100) === gx && Math.floor(y / 100) === gy),
});
const persistent = (id, damageType, dc = 15) => ({ id, slug: 'persistent-damage', system: { slug: 'persistent-damage', persistent: { damageType, dc } } });

/** The creature stands in cell (5,5). */
function world(item, { regions = [], hp = 10, max = 40, temp = 0, conditions = [], roomTerrain = null, flags = {}, regionsThrow = false, round = 2 } = {}) {
  const fx = [];
  const conds = [...conditions];
  const actorFlags = { ...flags };
  const actor = {
    id: 'c1', uuid: 'Actor.c1', type: 'npc', flags: actorFlags, conditions: conds,
    items: [], itemTypes: { action: [item], effect: fx, condition: conds },
    system: { attributes: { hp: { value: hp, max, temp } }, traits: { value: [] } },
    getActiveTokens: () => [{}],
    createEmbeddedDocuments: vi.fn(async (_t, sources) => sources.map((s, i) => { const d = { ...s, id: `new${fx.length + i}` }; fx.push(d); return d; })),
    updateEmbeddedDocuments: vi.fn(async () => {}),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => {
      for (const id of ids) for (const list of [fx, conds]) { const at = list.findIndex((e) => e.id === id); if (at >= 0) list.splice(at, 1); }
    }),
    update: vi.fn(async (changes) => { if ('system.attributes.hp.temp' in changes) actor.system.attributes.hp.temp = changes['system.attributes.hp.temp']; }),
    setFlag: vi.fn(async (m, k, v) => { actorFlags[m] = { ...(actorFlags[m] ?? {}), [k]: v }; }),
    applyDamage: vi.fn(async ({ damage }) => { const h = actor.system.attributes.hp; h.value = Math.max(0, Math.min(h.max, h.value - damage)); }),
  };
  const tokenFlags = roomTerrain ? { [MOD]: { terrain: roomTerrain } } : {};
  const npc = { id: 'c1', name: 'Caster', isDefeated: false, actor, token: { id: 't-c1', uuid: 'Scene.s.Token.c1', x: 500, y: 500, width: 1, height: 1, disposition: -1, flags: tokenFlags } };
  const flagStore = { agentTurnState: { combatantId: 'c1', round, turn: 0, mapIncrement: 0, actionsRemaining: 3, lastAction: null } };
  const scene = { grid: { size: 100, distance: 5 }, walls: { contents: [] }, regions: regionsThrow ? { get contents() { throw new Error('regions unreadable'); } } : regions };
  const combat = { round, turn: 0, scene, combatants: [npc], getFlag: (_m, k) => flagStore[k], setFlag: vi.fn(async (_m, k, v) => { flagStore[k] = v; }) };
  combat.turns = combat.combatants;
  return { combat, npc, actor, effects: fx, conds, flagStore };
}
const cand = (item) => ({ type: 'npcSelf', family: 'gatedSelf', itemId: item.id });
const offered = async (w, actions = 3) => (await computeNpcSelfEntries(w.combat, w.npc, actions)).filter((e) => e.family === 'gatedSelf');

describe('terrainKindsAround (#1744)', () => {
  it('reads the Region kinds in the own cell and the 8 neighbours; two squares away is outside', () => {
    const item = realItem('Rebuild', 'Desecrated Guardian');
    const w = world(item, { regions: [region('rubble', [[6, 6]]), region('water', [[7, 5]]), region('stone', [[3, 3]])] });
    const kinds = terrainKindsAround(w.combat, w.npc, 1);
    expect([...kinds].sort()).toEqual(['rubble']);
    expect([...terrainKindsAround(w.combat, w.npc, 0)]).toEqual([]);
    expect([...terrainKindsAround(w.combat, w.npc, 2)].sort()).toEqual(['rubble', 'stone', 'water']);
  });
  it('a two-square token reads the ring around its whole footprint', () => {
    const item = realItem('Rebuild', 'Desecrated Guardian');
    const w = world(item, { regions: [region('rubble', [[7, 5]])] });
    w.npc.token.width = 2;
    expect(terrainKindsAround(w.combat, w.npc, 1).has('rubble')).toBe(true);
  });
  it('returns null when the scene regions cannot be read', () => {
    const w = world(realItem('Rebuild', 'Desecrated Guardian'), { regionsThrow: true });
    expect(terrainKindsAround(w.combat, w.npc, 1)).toBeNull();
  });
});

describe('Rebuild (#1744)', () => {
  const REBUILD = ['Rebuild', 'Desecrated Guardian'];
  it('is offered with rubble or stone in its own cell or any of the 8 neighbours (diagonal included), as a 2-action heal', async () => {
    for (const cells of [[[5, 5]], [[6, 6]], [[4, 4]], [[5, 6]], [[6, 5]]]) {
      const w = world(realItem(...REBUILD), { regions: [region('rubble', cells)] });
      const [entry] = await offered(w);
      expect(entry, JSON.stringify(cells)).toMatchObject({ name: 'Rebuild', cost: 2, family: 'gatedSelf' });
      expect(entry.summary).toMatch(/rubble or stone/);
      expect(entry.summary).toMatch(/8d6/);
    }
    expect(await offered(world(realItem(...REBUILD), { regions: [region('stone', [[4, 6]])] }))).toHaveLength(1);
  });
  it('is not offered with rubble two squares away, other terrain adjacent, no regions, or unreadable terrain', async () => {
    expect(await offered(world(realItem(...REBUILD), { regions: [region('rubble', [[7, 5]])] }))).toEqual([]);
    expect(await offered(world(realItem(...REBUILD), { regions: [region('water', [[5, 6]])] }))).toEqual([]);
    expect(await offered(world(realItem(...REBUILD)))).toEqual([]);
    expect(await offered(world(realItem(...REBUILD), { regionsThrow: true }))).toEqual([]);
  });
  it('a disabled terrain behavior does not count', async () => {
    const w = world(realItem(...REBUILD), { regions: [region('rubble', [[5, 5]], { disabled: true })] });
    expect(await offered(w)).toEqual([]);
  });
  it('heals 8d6 as healing, posts the card, and the heal never exceeds max HP', async () => {
    const item = realItem(...REBUILD);
    const w = world(item, { regions: [region('rubble', [[6, 6]])], hp: 10, max: 40 });
    const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item));
    expect(r).toMatchObject({ performed: true, healed: 28, attacks: 0 });
    expect(w.actor.applyDamage).toHaveBeenCalledWith(expect.objectContaining({ damage: -28, token: w.npc.token }));
    expect(w.actor.system.attributes.hp.value).toBe(38);
    expect(w.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(item.toMessage).toHaveBeenCalledTimes(1);

    const item2 = realItem(...REBUILD);
    const w2 = world(item2, { regions: [region('rubble', [[5, 5]])], hp: 30, max: 40 });
    const r2 = await executeNpcSelfCandidate(w2.combat, w2.npc, cand(item2));
    expect(r2.healed).toBe(10);
    expect(w2.actor.system.attributes.hp.value).toBe(40);
  });
  it('the gate failing between the build and the use (the rubble gone) heals nothing and spends nothing', async () => {
    const item = realItem(...REBUILD);
    const regions = [region('rubble', [[6, 6]])];
    const w = world(item, { regions });
    expect(await offered(w)).toHaveLength(1);
    regions.length = 0;
    expect(await executeNpcSelfCandidate(w.combat, w.npc, cand(item))).toEqual({ performed: false });
    expect(w.actor.applyDamage).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
  });
});

describe('Wallow (#1744)', () => {
  const WALLOW = ['Wallow', 'Fattened War Pig'];
  const createdSource = (w) => w.actor.createEmbeddedDocuments.mock.calls[0][1][0];
  it('is offered anywhere (a one-action ungated entry) and says what it does', async () => {
    const [entry] = await offered(world(realItem(...WALLOW)));
    expect(entry).toMatchObject({ name: 'Wallow', cost: 1, family: 'gatedSelf' });
    expect(entry.summary).toMatch(/temporary/i);
  });
  it('dry ground: 1d8 temp HP, effect badge written, no DC change; the temp HP is written', async () => {
    const item = realItem(...WALLOW);
    const w = world(item, { temp: 0 });
    const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item));
    expect(r.performed).toBe(true);
    expect(w.actor.system.attributes.hp.temp).toBe(5);
    const source = createdSource(w);
    expect(source.system.badge).toMatchObject({ type: 'formula', value: '5' });
    expect(source.system.duration).toMatchObject({ unit: 'minutes', value: 1 });
    expect(source.flags[MOD].gatedSelfEffect).toBe('wallow');
    expect(source.flags[MOD]).not.toHaveProperty('agentSelfEffect');
    expect(r.text).toMatch(/5 temporary/);
  });
  it.each([
    ['in a water Region', { regions: [region('water', [[5, 5]])] }],
    ['in a rubble Region', { regions: [region('rubble', [[5, 5]])] }],
    ['in a mud room', { roomTerrain: 'mud' }],
    ['in a peat room', { roomTerrain: 'peat' }],
  ])('%s: 2d8 temp HP and the persistent flat check DC reduced by 1', async (_label, opts) => {
    const item = realItem(...WALLOW);
    const w = world(item, { ...opts, conditions: [persistent('p1', 'fire')] });
    totals['1d20'] = 14; // DC 15 - 1 = 14: a 14 recovers
    const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item));
    expect(r.performed).toBe(true);
    expect(w.actor.system.attributes.hp.temp).toBe(11);
    expect(createdSource(w).system.badge.value).toBe('11');
    expect(w.conds).toHaveLength(0); // recovered at DC 14
    expect(r.text).toMatch(/DC 14/);
  });
  it('rubble or water in a NEIGHBOURING square is not "in" the area: base tier', async () => {
    const item = realItem(...WALLOW);
    const w = world(item, { regions: [region('water', [[6, 5]])] });
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item));
    expect(w.actor.system.attributes.hp.temp).toBe(5);
  });
  it('unreadable terrain falls back to the base tier and still works', async () => {
    const item = realItem(...WALLOW);
    const w = world(item, { regionsThrow: true });
    expect((await executeNpcSelfCandidate(w.combat, w.npc, cand(item))).performed).toBe(true);
    expect(w.actor.system.attributes.hp.temp).toBe(5);
  });
  it('temp HP never lowers a larger existing amount', async () => {
    const item = realItem(...WALLOW);
    const w = world(item, { temp: 9 });
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item));
    expect(w.actor.system.attributes.hp.temp).toBe(9);
    expect(w.actor.update).not.toHaveBeenCalled();
  });
  it('the flat check recovers from ONE persistent acid, fire or mental effect only (the first listed), and not from others', async () => {
    const item = realItem(...WALLOW);
    const w = world(item, { conditions: [persistent('b', 'bleed'), persistent('f', 'fire'), persistent('a', 'acid'), persistent('m', 'mental')] });
    totals['1d20'] = 20;
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item));
    expect(w.conds.map((c) => c.id).sort()).toEqual(['b', 'f', 'm']); // exactly one (acid) removed
  });
  it('a failed flat check leaves the condition; bleed alone or no persistent damage rolls no flat check', async () => {
    const item = realItem(...WALLOW);
    const w = world(item, { conditions: [persistent('f', 'fire')] });
    totals['1d20'] = 14; // base DC 15
    const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item));
    expect(w.conds).toHaveLength(1);
    expect(r.text).toMatch(/DC 15/);
    const rolls = [];
    const Base = globalThis.Roll;
    globalThis.Roll = class extends Base { constructor(f) { super(f); rolls.push(f); } };
    const item2 = realItem(...WALLOW);
    const w2 = world(item2, { conditions: [persistent('b', 'bleed')] });
    await executeNpcSelfCandidate(w2.combat, w2.npc, cand(item2));
    expect(rolls).not.toContain('1d20');
    expect(w2.conds).toHaveLength(1);
  });
  it('the flat check uses the condition\'s own DC (assisted recovery DC 10) minus the reduction', async () => {
    const item = realItem(...WALLOW);
    const w = world(item, { roomTerrain: 'mud', conditions: [persistent('f', 'fire', 10)] });
    totals['1d20'] = 9;
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item));
    expect(w.conds).toHaveLength(0);
  });
  it('once per round: used this round it is not offered (and a forged candidate does nothing); the next round it is again', async () => {
    const item = realItem(...WALLOW);
    const w = world(item);
    expect((await executeNpcSelfCandidate(w.combat, w.npc, cand(item))).performed).toBe(true);
    expect(await offered(w)).toEqual([]);
    expect(await executeNpcSelfCandidate(w.combat, w.npc, cand(item))).toEqual({ performed: false });
    expect(w.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    w.combat.round = 3;
    expect(await offered(w)).toHaveLength(1);
  });
  it('a second Wallow replaces the first effect instead of stacking', async () => {
    const item = realItem(...WALLOW);
    const w = world(item);
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item));
    w.combat.round = 3;
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item));
    expect(w.effects).toHaveLength(1);
  });
  it('a missing compendium effect: nothing spent, no temp HP, no flat check, a log line, no throw', async () => {
    docs = {};
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const item = realItem(...WALLOW);
    const w = world(item, { conditions: [persistent('f', 'fire')] });
    expect(await executeNpcSelfCandidate(w.combat, w.npc, cand(item))).toEqual({ performed: false });
    expect(w.actor.system.attributes.hp.temp).toBe(0);
    expect(w.conds).toHaveLength(1);
    expect(item.toMessage).not.toHaveBeenCalled();
    expect(err).toHaveBeenCalled();
    expect(await offered(w)).toHaveLength(1); // nothing recorded: still available
  });
});

describe('Jury-Rig (#1744)', () => {
  const JURY = ['Jury-Rig', 'Capstan Swabbie'];
  it('is offered, applies Effect: Jury-Rig (TempHP 10 for 1 minute, own flag) and gives 10 temp HP', async () => {
    const item = realItem(...JURY);
    const w = world(item);
    expect(await offered(w)).toHaveLength(1);
    const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item));
    expect(r).toMatchObject({ performed: true, attacks: 0 });
    const [, [source]] = w.actor.createEmbeddedDocuments.mock.calls[0];
    expect(source.system.rules).toEqual([{ key: 'TempHP', value: 10 }]);
    expect(source.flags[MOD].gatedSelfEffect).toBe('jury-rig');
    expect(source.flags[MOD]).not.toHaveProperty('agentSelfEffect');
    expect(w.actor.system.attributes.hp.temp).toBe(10);
  });
  it('a second use inside the hour is refused: not offered, execution spends nothing; also in later rounds', async () => {
    const item = realItem(...JURY);
    const w = world(item);
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item));
    expect(w.actor.flags[MOD].abilityImmunity['jury-rig']).toBe(1000 + 3600);
    expect(await offered(w)).toEqual([]);
    w.combat.round = 9;
    expect(await offered(w)).toEqual([]);
    expect(await executeNpcSelfCandidate(w.combat, w.npc, cand(item))).toEqual({ performed: false });
    expect(w.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
  it('offered again once the hour has passed (the expired entry is not kept)', async () => {
    const item = realItem(...JURY);
    const w = world(item);
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item));
    globalThis.game.time.worldTime = 1000 + 3600 + 1;
    expect(await offered(w)).toHaveLength(1);
    w.combat.round = 5;
    expect((await executeNpcSelfCandidate(w.combat, w.npc, cand(item))).performed).toBe(true);
    expect(w.actor.flags[MOD].abilityImmunity['jury-rig']).toBe(1000 + 3600 + 1 + 3600);
  });
  it('a missing compendium effect: nothing spent, no immunity recorded, a log line', async () => {
    docs = {};
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const item = realItem(...JURY);
    const w = world(item);
    expect(await executeNpcSelfCandidate(w.combat, w.npc, cand(item))).toEqual({ performed: false });
    expect(w.actor.setFlag).not.toHaveBeenCalled();
    expect(w.actor.system.attributes.hp.temp).toBe(0);
    expect(err).toHaveBeenCalled();
    expect(await offered(w)).toHaveLength(1);
  });
});

describe('a gated ability with an unreadable table or changed text stays disabled (#1744)', () => {
  it('Rebuild with changed text is not offered even beside rubble', async () => {
    const item = realItem('Rebuild', 'Desecrated Guardian');
    item.system.description.value += '<p>Extra.</p>';
    const w = world(item, { regions: [region('rubble', [[5, 5]])] });
    expect(await offered(w)).toEqual([]);
    expect(await gatedSelfCandidate(w.combat, w.npc, item)).toBeNull();
  });
});
