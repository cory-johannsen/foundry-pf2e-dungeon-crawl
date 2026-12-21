import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { computeNpcSelfEntries, executeNpcSelfCandidate, gatedSelfCandidate } from '../scripts/dungeon-combat.mjs';
import { validateGatedTable, setGatedTable } from '../scripts/npc-gated-self.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';

// #1744 Task 2: Swig and Silver Sustenance (the item and coin gates), against the real pf2e 8.7.2 items and the
// reviewed table. The terrain-gated and ungated entries (Rebuild, Wallow, Jury-Rig) are tested in
// dungeon-combat-gated-terrain.test.mjs (Task 3).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const SLICE = load('tests/fixtures/npc-gated-self-slice.json');
const TABLE = validateGatedTable(load('data/npc-gated-self-abilities.json')).entries;
const MOD = 'pf2e-dungeon-crawl';
const effectDoc = (id) => {
  const e = SLICE.effects[id];
  return { slug: `effect-${id}`, name: e.name, toObject() { return { _id: 'orig', name: e.name, type: 'effect', system: { rules: structuredClone(e.rules), duration: { ...e.duration } } }; } };
};

let docs;
let rollTotal;
beforeEach(() => {
  installGlobals();
  setGatedTable(TABLE);
  rollTotal = 4;
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.total = rollTotal; return this; }
    async toMessage() {}
  };
  docs = {
    'Compendium.pf2e.bestiary-effects.Item.HArljmKc2IR7rtfc': effectDoc('HArljmKc2IR7rtfc'),
    'Compendium.pf2e.bestiary-effects.Item.AelmQNBS2ZDuYs7k': effectDoc('AelmQNBS2ZDuYs7k'),
  };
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
const inv = (id, name, type, quantity, { slug = null, stackGroup = null } = {}) => ({ id, name, type, slug, system: { quantity, slug, stackGroup } });
const whiskey = (q = 1, name = 'Whiskey', id = 'w1') => inv(id, name, 'consumable', q, { slug: 'alcohol' });
const silverPieces = (q, id = 's1') => inv(id, 'Silver Pieces', 'treasure', q, { slug: 'silver-pieces', stackGroup: 'coins' });

/** The caster's world: `inventory` is the non-action items (Foundry documents), `effects` the effects it already has. */
function world(item, { inventory = [], effects = [], hp = 10, max = 20 } = {}) {
  const items = [...inventory];
  const fx = [...effects];
  const actor = {
    id: 'c1', uuid: 'Actor.c1', type: 'npc', flags: {}, conditions: [],
    items, itemTypes: { action: [item], effect: fx },
    system: { attributes: { hp: { value: hp, max } }, traits: { value: [] } },
    getActiveTokens: () => [{}],
    createEmbeddedDocuments: vi.fn(async (_t, sources) => sources.map((s, i) => { const d = { ...s, id: `new${fx.length + i}` }; fx.push(d); return d; })),
    updateEmbeddedDocuments: vi.fn(async (_t, updates) => { for (const u of updates) { const d = items.find((i) => i.id === u._id); d.system.quantity = u['system.quantity']; } }),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => {
      for (const id of ids) for (const list of [items, fx]) { const at = list.findIndex((e) => e.id === id); if (at >= 0) list.splice(at, 1); }
    }),
    applyDamage: vi.fn(async ({ damage }) => { const h = actor.system.attributes.hp; h.value = Math.max(0, Math.min(h.max, h.value - damage)); }),
  };
  const npc = { id: 'c1', name: 'Caster', isDefeated: false, actor, token: { id: 't-c1', uuid: 'Scene.s.Token.c1', x: 0, y: 0, width: 1, height: 1, disposition: -1 } };
  const flags = { agentTurnState: { combatantId: 'c1', round: 2, turn: 0, mapIncrement: 0, actionsRemaining: 3, lastAction: null } };
  const combat = { round: 2, turn: 0, scene: { grid: { size: 100, distance: 5 }, walls: { contents: [] } }, combatants: [npc], getFlag: (_m, k) => flags[k], setFlag: vi.fn(async () => {}) };
  combat.turns = combat.combatants;
  return { combat, npc, actor, items, effects: fx };
}
const cand = (item) => ({ type: 'npcSelf', family: 'gatedSelf', itemId: item.id });
const offered = async (w, actions = 3) => (await computeNpcSelfEntries(w.combat, w.npc, actions)).filter((e) => e.family === 'gatedSelf');

describe('Swig: offered only with an Alcohol bottle (#1744)', () => {
  it('is offered with the bottle, as a 2-action entry that says what it consumes', async () => {
    const item = realItem('Swig', 'Dockhand');
    const w = world(item, { inventory: [whiskey()] });
    const entries = await offered(w);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ name: 'Swig', cost: 2, tier: 2, itemId: item.id, family: 'gatedSelf' });
    expect(entries[0].summary).toMatch(/alcohol/i);
    expect(entries[0].summary).toMatch(/consum|uses up|drinks/i);
  });
  it('is not offered with no bottle, an empty stack, an empty bottle, or a different consumable', async () => {
    for (const inventory of [[], [whiskey(0)], [inv('b', 'Empty Bottle', 'equipment', 3)], [inv('x', 'Slumber Wine', 'consumable', 1, { slug: 'slumber-wine' })]]) {
      const w = world(realItem('Swig', 'Dockhand'), { inventory });
      expect(await offered(w), JSON.stringify(inventory)).toEqual([]);
    }
  });
  it('a differently named drink with the alcohol slug is a bottle (the real Dockhand carries a Whiskey)', async () => {
    const w = world(realItem('Swig', 'Dockhand'), { inventory: [whiskey(1, 'Cheap Beer')] });
    expect(await offered(w)).toHaveLength(1);
  });
  it('is not offered with fewer than 2 actions left, and a changed description disables it', async () => {
    const item = realItem('Swig', 'Dockhand');
    const w = world(item, { inventory: [whiskey()] });
    expect(await offered(w, 1)).toEqual([]);
    item.system.description.value += '<p>It also heals.</p>';
    expect(await offered(w)).toEqual([]);
  });
  it('a spent frequency offers nothing', async () => {
    const item = realItem('Swig', 'Dockhand');
    item.system.frequency = { max: 1, per: 'day', value: 0 };
    const w = world(item, { inventory: [whiskey()] });
    expect(await gatedSelfCandidate(w.combat, w.npc, item)).toBeNull();
  });
});

describe('Swig: execution (#1744)', () => {
  it('Dockhand: consumes the last bottle, creates the Swig effect (+2 melee damage, +2 vs fear, Off-Guard) with its own flag and NOT agentSelfEffect, posts the card', async () => {
    const item = realItem('Swig', 'Dockhand');
    const w = world(item, { inventory: [whiskey(1), inv('b', 'Empty Bottle', 'equipment', 3)] });
    const result = await executeNpcSelfCandidate(w.combat, w.npc, cand(item));
    expect(result).toMatchObject({ performed: true, attacks: 0 });
    expect(w.items.map((i) => i.id)).toEqual(['b']); // the Whiskey is gone, the Empty Bottle stays
    expect(w.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const [, [source]] = w.actor.createEmbeddedDocuments.mock.calls[0];
    expect(source.system.rules).toEqual([
      { key: 'FlatModifier', selector: 'melee-strike-damage', type: 'item', value: 2 },
      { key: 'FlatModifier', predicate: ['item:trait:fear'], selector: 'saving-throw', type: 'item', value: 2 },
      { key: 'GrantItem', inMemoryOnly: true, uuid: 'Compendium.pf2e.conditionitems.Item.Off-Guard' },
    ]);
    expect(source.system.duration).toMatchObject({ unit: 'minutes', value: 1 });
    expect(source.flags[MOD].gatedSelfEffect).toBe('swig');
    expect(source.flags[MOD]).not.toHaveProperty('agentSelfEffect');
    expect(source.system.context.origin).toMatchObject({ actor: 'Actor.c1', item: item.uuid });
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
  it('#3445: a troop gets the Swig effect on every segment actor (live shape: otherSegments), a drop on the own actor is reported, not claimed', async () => {
    const mkSeg = (id) => ({ id, uuid: `Scene.s.Token.${id}.Actor.${id}`, type: 'npc', system: { traits: { value: ['troop'] } }, itemTypes: { effect: [] }, created: [], createEmbeddedDocuments: vi.fn(async (_t, src) => { const m = src.map((x, i) => ({ ...x, id: `${id}-fx${i}` })); return m; }) });
    const item = realItem('Swig', 'Dockhand');
    const w = world(item, { inventory: [whiskey(1)] });
    w.actor.system.traits.value = ['troop'];
    const segs = [mkSeg('s2'), mkSeg('s3')];
    w.actor.otherSegments = segs; // pf2e.mjs ~37847: the OTHER segments' actors; combatant.tokens has just the own token
    w.npc.tokens = [w.npc.token];
    expect(await executeNpcSelfCandidate(w.combat, w.npc, cand(item))).toMatchObject({ performed: true });
    expect(w.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    for (const sg of segs) {
      expect(sg.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
      expect(sg.createEmbeddedDocuments.mock.calls[0][1][0].flags[MOD].gatedSelfEffect).toBe('swig');
    }
    const w2 = world(realItem('Swig', 'Dockhand'), { inventory: [whiskey(1)] });
    w2.actor.system.traits.value = ['troop'];
    const seg = mkSeg('s9');
    w2.actor.otherSegments = [seg];
    w2.actor.createEmbeddedDocuments = vi.fn(async () => []); // an immune actor: pf2e drops the effect
    const it2 = w2.actor.itemTypes.action[0];
    const r = await executeNpcSelfCandidate(w2.combat, w2.npc, cand(it2));
    expect(JSON.stringify(r)).toMatch(/could not apply its effect/); // the drop is reported, not claimed (the bottle was already drunk)
    expect(JSON.stringify(r)).not.toMatch(/gains its effect/);
    expect(seg.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it('#3445: this ability\'s earlier effect is removed from every troop segment before the new one lands', async () => {
    const item = realItem('Swig', 'Dockhand');
    const stale = (id) => ({ id, name: 'Effect: Swig', flags: { [MOD]: { gatedSelfEffect: 'swig' } }, system: { context: { origin: { item: item.uuid } } } });
    const w = world(item, { inventory: [whiskey(1)], effects: [stale('own-old')] });
    w.actor.system.traits.value = ['troop'];
    const seg = { id: 's2', uuid: 'Scene.s.Token.s2.Actor.s2', type: 'npc', system: { traits: { value: ['troop'] } }, itemTypes: { effect: [stale('seg-old')] } };
    seg.createEmbeddedDocuments = vi.fn(async (_t, src) => src.map((x, i) => { const d = { ...x, id: `seg-new${i}` }; seg.itemTypes.effect.push(d); return d; }));
    seg.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { seg.itemTypes.effect = seg.itemTypes.effect.filter((e) => !ids.includes(e.id)); });
    w.actor.otherSegments = [seg];
    w.npc.tokens = [w.npc.token];
    expect(await executeNpcSelfCandidate(w.combat, w.npc, cand(item))).toMatchObject({ performed: true });
    expect(seg.itemTypes.effect.map((e) => e.id)).toEqual(['seg-new0']);
    expect(w.effects.map((e) => e.id)).not.toContain('own-old');
  });
  it('Dockhand Cultist: the same bonuses with its own penalty, Clumsy 1', async () => {
    const item = realItem('Swig', 'Dockhand Cultist');
    const w = world(item, { inventory: [whiskey()] });
    expect((await executeNpcSelfCandidate(w.combat, w.npc, cand(item))).performed).toBe(true);
    const [, [source]] = w.actor.createEmbeddedDocuments.mock.calls[0];
    expect(source.system.rules.at(-1)).toEqual({ key: 'GrantItem', inMemoryOnly: true, uuid: 'Compendium.pf2e.conditionitems.Item.Clumsy' });
    expect(source.system.rules.slice(0, 2).map((r) => r.value)).toEqual([2, 2]);
  });
  it('a stack of two bottles loses one (quantity update, not a delete)', async () => {
    const item = realItem('Swig', 'Dockhand');
    const w = world(item, { inventory: [whiskey(2)] });
    expect((await executeNpcSelfCandidate(w.combat, w.npc, cand(item))).performed).toBe(true);
    expect(w.actor.updateEmbeddedDocuments).toHaveBeenCalledWith('Item', [{ _id: 'w1', 'system.quantity': 1 }]);
    expect(w.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    expect(w.items[0].system.quantity).toBe(1);
  });
  it('a second Swig in one turn: the bottle is gone after the first, so it is not offered and a stale candidate does nothing', async () => {
    const item = realItem('Swig', 'Dockhand');
    const w = world(item, { inventory: [whiskey(1)] });
    expect((await executeNpcSelfCandidate(w.combat, w.npc, cand(item))).performed).toBe(true);
    expect(await offered(w)).toEqual([]);
    const again = await executeNpcSelfCandidate(w.combat, w.npc, cand(item));
    expect(again).toEqual({ performed: false });
    expect(w.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
  it('a second bottle replaces the first Swig effect instead of stacking it', async () => {
    const item = realItem('Swig', 'Dockhand');
    const w = world(item, { inventory: [whiskey(2)] });
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item));
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item));
    expect(w.effects).toHaveLength(1);
    expect(w.items).toHaveLength(0);
  });
  it('the gate failing between the candidate build and the execution consumes nothing and reports not performed', async () => {
    const item = realItem('Swig', 'Dockhand');
    const w = world(item, { inventory: [whiskey(1)] });
    expect(await offered(w)).toHaveLength(1);
    w.items.length = 0; // the bottle was just used by something else
    expect(await executeNpcSelfCandidate(w.combat, w.npc, cand(item))).toEqual({ performed: false });
    expect(w.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(w.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
  });
  it('an effect missing from the compendium spends nothing', async () => {
    docs = {};
    const item = realItem('Swig', 'Dockhand');
    const w = world(item, { inventory: [whiskey(1)] });
    expect(await executeNpcSelfCandidate(w.combat, w.npc, cand(item))).toEqual({ performed: false });
    expect(w.items).toHaveLength(1);
    expect(item.toMessage).not.toHaveBeenCalled();
  });
});

describe('Silver Sustenance (#1744)', () => {
  it('is offered with exactly 10 sp, not with 9, not with gold alone', async () => {
    const make = (inventory) => world(realItem('Silver Sustenance', 'Ailuran'), { inventory });
    expect(await offered(make([silverPieces(10)]))).toHaveLength(1);
    expect(await offered(make([silverPieces(9)]))).toEqual([]);
    expect(await offered(make([inv('g', 'Gold Pieces', 'treasure', 50, { slug: 'gold-pieces', stackGroup: 'coins' })]))).toEqual([]);
    expect(await offered(make([]))).toEqual([]);
    const [entry] = await offered(make([silverPieces(10)]));
    expect(entry).toMatchObject({ name: 'Silver Sustenance', cost: 1 });
    expect(entry.summary).toMatch(/10 sp/);
    expect(entry.summary).toMatch(/1d6/);
  });
  it('exactly 10 sp: the stack is deleted, the heal rolls 1d6 and is applied as healing', async () => {
    const item = realItem('Silver Sustenance', 'Ailuran');
    const w = world(item, { inventory: [silverPieces(10)], hp: 10 });
    const result = await executeNpcSelfCandidate(w.combat, w.npc, cand(item));
    expect(result).toMatchObject({ performed: true, healed: 4, attacks: 0 });
    expect(w.items).toEqual([]);
    expect(w.actor.applyDamage).toHaveBeenCalledWith({ damage: -4, token: w.npc.token });
    expect(w.actor.system.attributes.hp.value).toBe(14);
    expect(w.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
  it('a stack above 10 loses exactly 10 and keeps the rest', async () => {
    const item = realItem('Silver Sustenance', 'Ailuran');
    const w = world(item, { inventory: [silverPieces(37)] });
    expect((await executeNpcSelfCandidate(w.combat, w.npc, cand(item))).performed).toBe(true);
    expect(w.actor.updateEmbeddedDocuments).toHaveBeenCalledWith('Item', [{ _id: 's1', 'system.quantity': 27 }]);
    expect(w.items[0].system.quantity).toBe(27);
  });
  it('the heal never exceeds max HP and reports what was actually regained', async () => {
    rollTotal = 6;
    const item = realItem('Silver Sustenance', 'Ailuran');
    const w = world(item, { inventory: [silverPieces(10)], hp: 18, max: 20 });
    const result = await executeNpcSelfCandidate(w.combat, w.npc, cand(item));
    expect(result.healed).toBe(2);
    expect(w.actor.system.attributes.hp.value).toBe(20);
  });
  it('9 sp at execution (spent between build and use): not performed, nothing spent, no card', async () => {
    const item = realItem('Silver Sustenance', 'Ailuran');
    const w = world(item, { inventory: [silverPieces(10)] });
    expect(await offered(w)).toHaveLength(1);
    w.items[0].system.quantity = 9;
    expect(await executeNpcSelfCandidate(w.combat, w.npc, cand(item))).toEqual({ performed: false });
    expect(w.items[0].system.quantity).toBe(9);
    expect(w.actor.applyDamage).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
  });
});

describe('a gated-table ability never falls through to the generic parser (#1744)', () => {
  it('Rebuild with no rubble nearby is not offered and nothing else is offered in its place', async () => {
    const item = realItem('Rebuild', 'Desecrated Guardian');
    const w = world(item, { inventory: [whiskey(), silverPieces(50)] });
    w.combat.scene.regions = [];
    expect(await computeNpcSelfEntries(w.combat, w.npc, 3)).toEqual([]);
    expect(await gatedSelfCandidate(w.combat, w.npc, item)).toBeNull();
    expect(await executeNpcSelfCandidate(w.combat, w.npc, cand(item))).toEqual({ performed: false });
    expect(w.actor.applyDamage).not.toHaveBeenCalled();
  });
});
