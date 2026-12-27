import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { computeNpcSelfEntries, executeNpcSelfCandidate, markedTargetCandidates } from '../scripts/dungeon-combat.mjs';
import { validateMarkedTable, markedEntryFor, setMarkedTable, LEFT_OUT } from '../scripts/npc-marked-target.mjs';
import { descriptionHash } from '../scripts/npc-prose-table.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';

// #3233: the Mark for Death texts (pf2e 8.7.2): Paskis Nine-Knives; Gray Gardener Assassin and Zintaya Calbieste
// (one shared text); Siora Fallowglade. Hryngar Skull Collector and the Executioner stay out (a first-hit toggle
// nothing flips). Real items from tests/fixtures/npc-marked-target-slice.json, compendium shape (slug null) beside
// the live shape (slug derived from the name).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const slice = load('tests/fixtures/npc-marked-target-slice.json');
const raw = load('data/npc-marked-target-abilities.json');
const EFFECT_ID = 'fmV1sTpTeceqsX7j';
const effectRules = (uuid) => slice.effects[uuid.split('.').at(-1)]?.rules ?? null;
const TABLE = validateMarkedTable(raw, { effectRules });
const MOD = 'pf2e-dungeon-crawl';

const textOf = (f) => f.item.system.description.value;
const plain = (f) => textOf(f).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const allMfd = slice.entries.filter((f) => f.name === 'Mark for Death');
const DRIVEN = ['14adedf46ae20b', '01438e1e4f3b91']; // #3352: the Hryngar Skull Collector and Executioner texts, driven by first-attack-toggle.mjs
const mfd = allMfd.filter((f) => !DRIVEN.includes(f.descriptionHash));
const paskis = mfd.find((f) => f.actors.includes('Paskis Nine-Knives'));
const gray = mfd.find((f) => f.actors.includes('Gray Gardener Assassin'));
const siora = mfd.find((f) => f.actors.includes('Siora Fallowglade'));
const hryngar = allMfd.filter((f) => DRIVEN.includes(f.descriptionHash));
const rulesOf = (f) => f.item.system.rules;
const entryOf = (f) => TABLE.entries.find((e) => e.name === 'Mark for Death' && e.descriptionHash === f.descriptionHash);

describe('Mark for Death entries (#3233)', () => {
  it('the table validates with the real effect rules and carries the three entries (and #3352 the two first-hit ones)', () => {
    expect(TABLE.problems).toEqual([]);
    expect(mfd).toHaveLength(3);
    expect(TABLE.entries.filter((e) => e.name === 'Mark for Death').map((e) => e.key).sort()).toEqual([
      'marked-target|mark-for-death-01438e1e', 'marked-target|mark-for-death-14adedf4',
      'marked-target|mark-for-death-gray-gardener', 'marked-target|mark-for-death-paskis', 'marked-target|mark-for-death-siora',
    ]);
  });
  it('the linked effect is one unlimited TokenMark mark-for-death, shared by all three', () => {
    const eff = slice.effects[EFFECT_ID];
    expect(eff.rules).toEqual([{ key: 'TokenMark', slug: 'mark-for-death' }]);
    expect(eff.duration).toMatchObject({ unit: 'unlimited' });
    for (const f of mfd) {
      const e = entryOf(f);
      expect(e.casterEffectUuid).toBe(`Compendium.pf2e.bestiary-effects.Item.${EFFECT_ID}`);
      expect(e.abilitySlug).toBe('mark-for-death');
      expect(e.markSlug).toBe('mark-for-death');
      expect(e.allyEffect).toBeUndefined();
      expect(e.riders).toBeUndefined();
      expect(e.fixture).toEqual({ name: 'Mark for Death', cost: f.item.system.actions.value, descriptionHash: descriptionHash(textOf(f)) });
    }
  });
  it('costs and constraints follow each text; Gray Gardener and Zintaya share one entry', () => {
    expect([entryOf(paskis), entryOf(gray), entryOf(siora)].map((e) => [e.cost, e.target])).toEqual([
      [3, { requires: 'see' }], [3, { requires: 'seeAndHear' }], [2, { requires: 'see' }],
    ]);
    expect(entryOf(gray).heldBy).toEqual(['Gray Gardener Assassin', 'Zintaya Calbieste']);
    expect(entryOf(paskis).reviewer).toMatch(/observe/);
    expect(entryOf(paskis).reviewer).toMatch(/sight only/);
    expect(entryOf(paskis).reviewer).not.toMatch(/OWNER REVIEW/i);
  });
  it("every benefit in each text is carried by the item's own rules, all predicated on the mark", () => {
    for (const f of [paskis, gray, siora]) {
      for (const r of rulesOf(f)) expect(JSON.stringify(r.predicate), f.actors.join()).toMatch(/target:mark:mark-for-death/);
      expect(rulesOf(f).filter((r) => r.key === 'RollOption' || r.toggleable), f.actors.join()).toEqual([]);
      const seek = rulesOf(f).find((r) => r.selector === 'perception');
      expect(seek).toMatchObject({ key: 'FlatModifier', type: 'circumstance', value: 2, predicate: ['action:seek', 'self:effect:mark-for-death', 'target:mark:mark-for-death'] });
      expect(plain(f)).toMatch(/\+2 circumstance bonus to Perception checks to .*seek.* (?:the|her) (?:mark|target)/i);
    }
    // Paskis and Gray Gardener: Feint +2
    for (const f of [paskis, gray]) {
      expect(plain(f)).toMatch(/Deception checks to .*feint/i);
      expect(rulesOf(f).find((r) => r.selector === 'deception')).toMatchObject({ key: 'FlatModifier', type: 'circumstance', value: 2, predicate: ['action:feint', 'target:mark:mark-for-death'] });
    }
    // Paskis: +2 precision on sneak attacks against an off-guard mark
    expect(plain(paskis)).toMatch(/sneak attacks against her mark deal an additional 2 precision damage/);
    expect(rulesOf(paskis).find((r) => r.selector === 'strike-damage')).toMatchObject({ damageCategory: 'precision', value: 2, predicate: ['target:mark:mark-for-death', 'target:condition:off-guard'] });
    // Gray Gardener: melee and ranged Strikes gain deadly d8 (NPC strikes of both kinds are `melee` items)
    expect(plain(gray)).toMatch(/melee and ranged Strikes gain the deadly d8/);
    expect(rulesOf(gray).find((r) => r.key === 'ItemAlteration')).toMatchObject({ itemType: 'melee', mode: 'add', property: 'traits', value: 'deadly-d8', predicate: ['target:mark:mark-for-death'] });
    // Siora: deadly d8 on the shadow-hand Strike only
    expect(plain(siora)).toMatch(/spectral hand Strikes against her target gain the deadly d8/);
    expect(rulesOf(siora).find((r) => r.key === 'ItemAlteration')).toMatchObject({ itemType: 'melee', value: 'deadly-d8', predicate: ['target:mark:mark-for-death', 'item:slug:shadow-hand'] });
  });
  it('matching: each item matches its own entry by name and hash; Gray Gardener and Zintaya share; changed text matches none', () => {
    setMarkedTable(TABLE.entries);
    try {
      for (const f of mfd) {
        expect(markedEntryFor(f.item)).toBe(entryOf(f));
        expect(markedEntryFor({ ...f.item, slug: 'mark-for-death' })).toBe(entryOf(f)); // live shape: slug derived
        const changed = structuredClone(f.item);
        changed.system.description.value = textOf(f).replace('designate', 'XXX');
        expect(markedEntryFor(changed)).toBeNull();
      }
      expect(gray.actors).toEqual(['Gray Gardener Assassin', 'Zintaya Calbieste']);
      expect(entryOf(paskis)).not.toBe(entryOf(siora));
    } finally { setMarkedTable(null); }
  });
  it('#3352: the Hryngar Skull Collector and Executioner texts are entries; their first-attack toggle is the first-attack table\'s, and Mark for Death is no longer left out', () => {
    expect(LEFT_OUT.find((l) => l.name === 'Mark for Death')).toBeUndefined();
    expect(hryngar.map((f) => f.actors.join())).toEqual(['Hryngar Skull Collector', 'Executioner']);
    const table = load('data/npc-first-attack-toggles.json').entries;
    setMarkedTable(TABLE.entries);
    try {
      for (const f of hryngar) {
        expect(rulesOf(f).some((r) => r.key === 'RollOption' && r.toggleable && r.option === 'first-attack')).toBe(true);
        expect(markedEntryFor(f.item)).toBe(entryOf(f));
        expect(entryOf(f)).toMatchObject({ cost: 1, target: { requires: 'see' }, markSlug: 'mark-for-death' });
        expect(table.some((r) => r.name === 'Mark for Death' && r.descriptionHash === f.descriptionHash && r.source === 'mark-for-death')).toBe(true);
      }
    } finally { setMarkedTable(null); }
  });
});

// ---- offer / execute, through the real engine ----
let nextId = 0;
function realItem(f, { live = false } = {}) {
  const id = `item${nextId++}`;
  return {
    ...structuredClone(f.item), id, uuid: `Actor.c1.Item.${id}`, slug: live ? 'mark-for-death' : null,
    toMessage: vi.fn(async () => {}),
    update: vi.fn(async () => {}),
    getOriginData: () => ({ rollOptions: [] }),
  };
}
function foeActor(id) {
  return { id, uuid: `Actor.${id}`, type: 'npc', conditions: [], itemTypes: { action: [], effect: [] }, system: { attributes: { hp: { value: 20, max: 20 } }, traits: { value: [] } }, attributes: { immunities: [] }, saves: { will: { mod: 5 } }, increaseCondition: vi.fn(async () => {}), getCondition: () => null };
}
function world(item, { foes = [], walls = [], casterConditions = [], existing = [] } = {}) {
  const effects = [...existing];
  const actor = {
    id: 'c1', uuid: 'Actor.c1', type: 'npc', flags: {}, conditions: casterConditions, items: [item],
    itemTypes: { action: [item], effect: effects },
    system: { attributes: { hp: { value: 10, max: 20 } }, traits: { value: [] } },
    getActiveTokens: () => [{}],
    createEmbeddedDocuments: vi.fn(async (_t, sources) => sources.map((s, i) => { const d = { ...s, id: `new${effects.length + i}` }; effects.push(d); return d; })),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const id of ids) effects.splice(effects.findIndex((e) => e.id === id), 1); }),
  };
  const npc = { id: 'c1', name: 'Caster', isDefeated: false, actor, token: { id: 't-c1', uuid: 'Scene.s.Token.c1', x: 0, y: 0, width: 1, height: 1, disposition: -1 } };
  const foeCombatants = foes.map((f) => ({ id: f.id, name: f.id, isDefeated: false, actor: foeActor(f.id), token: { id: `t-${f.id}`, uuid: `Scene.s.Token.${f.id}`, x: f.square * 100, y: 0, width: 1, height: 1, disposition: 1 } }));
  const flags = { agentTurnState: { combatantId: 'c1', round: 2, turn: 0, mapIncrement: 0, actionsRemaining: 3, lastAction: null } };
  const combat = { round: 2, turn: 0, scene: { grid: { size: 100, distance: 5 }, walls: { contents: walls } }, combatants: [npc, ...foeCombatants], getFlag: (_m, k) => flags[k], setFlag: vi.fn(async () => {}) };
  combat.turns = combat.combatants;
  return { combat, npc, actor, effects };
}
const wallBetween = (square) => ({ c: [square * 100, -1000, square * 100, 1000], move: 20, door: 0, ds: 0 });

describe('Mark for Death through the engine (#3233)', () => {
  beforeEach(() => {
    installGlobals();
    setMarkedTable(TABLE.entries);
    globalThis.fromUuid = vi.fn(async (uuid) => ({ slug: `effect-${uuid.split('.').at(-1)}`, name: 'Effect: Mark for Death', toObject() { return { _id: 'o', name: 'Effect: Mark for Death', type: 'effect', system: { rules: [{ key: 'TokenMark', slug: 'mark-for-death' }], duration: { unit: 'unlimited' } } }; } }));
  });
  afterEach(() => { setMarkedTable(null); vi.restoreAllMocks(); });

  for (const live of [false, true]) {
    const shape = live ? 'live shape (derived slug)' : 'compendium shape (slug null)';
    it(`Paskis, ${shape}: offered for a foe she can see, not for one behind a wall`, async () => {
      const item = realItem(paskis, { live });
      const w = world(item, { foes: [{ id: 'seen', square: 2 }, { id: 'hidden', square: 6 }], walls: [wallBetween(4)] });
      expect((await markedTargetCandidates(w.combat, w.npc, item)).map((c) => c.target.id)).toEqual(['seen']);
      const entries = (await computeNpcSelfEntries(w.combat, w.npc, 3)).filter((e) => e.family === 'markedTarget');
      expect(entries.map((e) => [e.name, e.cost, e.targetId])).toEqual([['Mark for Death', 3, 'seen']]);
    });
    it(`Gray Gardener, ${shape}: needs sight and hearing; not offered when deafened or behind a wall`, async () => {
      const item = realItem(gray, { live });
      const plainW = world(item, { foes: [{ id: 'f', square: 2 }] });
      expect((await markedTargetCandidates(plainW.combat, plainW.npc, item)).map((c) => c.target.id)).toEqual(['f']);
      const deaf = world(item, { foes: [{ id: 'f', square: 2 }], casterConditions: [{ slug: 'deafened' }] });
      expect(await markedTargetCandidates(deaf.combat, deaf.npc, item)).toEqual([]);
      const walled = world(item, { foes: [{ id: 'f', square: 6 }], walls: [wallBetween(4)] });
      expect(await markedTargetCandidates(walled.combat, walled.npc, item)).toEqual([]);
    });
    it(`Siora, ${shape}: costs 2 and needs sight`, async () => {
      const item = realItem(siora, { live });
      const w = world(item, { foes: [{ id: 'seen', square: 2 }, { id: 'hidden', square: 6 }], walls: [wallBetween(4)] });
      const entries = (await computeNpcSelfEntries(w.combat, w.npc, 3)).filter((e) => e.family === 'markedTarget');
      expect(entries.map((e) => [e.cost, e.targetId])).toEqual([[2, 'seen']]);
    });
  }
  // #3374: "see" is the caster's own sight. A Blinded caster observes nothing, so it is not offered the mark, even for a
  // foe in the open. Conditions: the array shape the other tests use, and the live shape (a Foundry Collection whose
  // iterator yields the condition documents, each with a slug).
  const liveConditions = (...slugs) => new (class extends Map { [Symbol.iterator]() { return this.values(); } })(slugs.map((slug, i) => [`c${i}`, { id: `c${i}`, slug }]));
  for (const [shape, mk] of [['array', (...s) => s.map((slug) => ({ slug }))], ['live Collection', liveConditions]]) {
    for (const [who, f] of [['Paskis', paskis], ['Siora', siora], ['Gray Gardener', gray]]) {
      it(`${who}, ${shape}: a Blinded caster is not offered Mark for Death for a foe in the open; a sighted one is`, async () => {
        const item = realItem(f, { live: true });
        const blind = world(item, { foes: [{ id: 'f', square: 2 }], casterConditions: mk('blinded') });
        expect(await markedTargetCandidates(blind.combat, blind.npc, item)).toEqual([]);
        expect((await computeNpcSelfEntries(blind.combat, blind.npc, 3)).filter((e) => e.family === 'markedTarget')).toEqual([]);
        const sighted = world(item, { foes: [{ id: 'f', square: 2 }], casterConditions: mk('frightened') });
        expect((await markedTargetCandidates(sighted.combat, sighted.npc, item)).map((c) => c.target.id)).toEqual(['f']);
      });
    }
  }
  it('Paskis: an unreadable condition list fails closed (no sight is assumed)', async () => {
    const item = realItem(paskis, { live: true });
    const w = world(item, { foes: [{ id: 'f', square: 2 }] });
    w.actor.conditions = undefined;
    expect(await markedTargetCandidates(w.combat, w.npc, item)).toEqual([]);
  });
  it('a second use replaces the first mark (new created, old deleted) and flags the caster and ability', async () => {
    const item = realItem(paskis, { live: true });
    const w = world(item, { foes: [{ id: 'a', square: 2 }, { id: 'b', square: 3 }] });
    w.effects.push({ id: 'OLD', flags: { [MOD]: { agentSelfEffect: true, markedBy: 'mark-for-death', markCasterId: 'c1', markTargetTokenUuid: 'Scene.s.Token.a' } } });
    const r = await executeNpcSelfCandidate(w.combat, w.npc, { type: 'npcSelf', family: 'markedTarget', itemId: item.id, targetId: 'b' });
    expect(r.performed).toBe(true);
    const created = w.actor.createEmbeddedDocuments.mock.calls[0][1][0];
    expect(created.system.rules[0]).toMatchObject({ key: 'TokenMark', slug: 'mark-for-death', uuid: 'Scene.s.Token.b' });
    expect(created.flags[MOD]).toMatchObject({ markedBy: 'mark-for-death', markCasterId: 'c1', markTargetTokenUuid: 'Scene.s.Token.b' });
    expect(w.effects.map((e) => e.id)).not.toContain('OLD');
    expect(w.effects).toHaveLength(1);
  });
});
