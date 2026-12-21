// tests/dungeon-combat-npc-hear-command-execute.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { executeNpcSelfCandidate } from '../scripts/dungeon-combat.mjs';
import { restrictedQuickenedSource } from '../scripts/hear-and-understand.mjs';
import { installGlobals, makeCombatant, makeCombat, MODULE_ID } from './helpers/feat-execution-fixture.mjs';

// #1772: executeNpcSelfCandidate's hearCommandQuickened branch (Bellowing Command).
const fx = JSON.parse(readFileSync(new URL('./fixtures/npc-hear-command-items.json', import.meta.url), 'utf8'));

function bellowing() {
  return {
    ...structuredClone(fx.bellowing.item), id: 'bc1', slug: 'bellowing-command', uuid: 'Actor.boss.Item.bc1',
    getOriginData: () => ({ rollOptions: [] }),
    update: vi.fn(async () => {}),
    toMessage: vi.fn(async () => {}),
  };
}
function makeOgre(id, gx, gy) {
  const c = makeCombatant({ id, gx, gy, disposition: -1 });
  c.name = id;
  c.actor.name = 'Ogre Warrior';
  c.actor.uuid = `Actor.${id}`;
  c.actor.system.traits.value = ['giant', 'humanoid'];
  c.actor.system.details = { languages: { value: ['common', 'jotun'], details: '' } };
  c.actor.itemTypes.melee = [];
  return c;
}

beforeEach(() => {
  installGlobals();
});

function setup({ order = ['ally1', 'boss', 'ally2'], round = 3 } = {}) {
  const item = bellowing();
  const boss = makeCombatant({ id: 'boss', gx: 1, gy: 1, disposition: -1 });
  boss.actor.uuid = 'Actor.boss';
  boss.actor.system.details = { languages: { value: ['common', 'jotun'], details: '' } };
  boss.actor.items = [item];
  boss.actor.itemTypes.action = [item];
  boss.actor.itemTypes.melee = [];
  const ally1 = makeOgre('ally1', 2, 1);
  const ally2 = makeOgre('ally2', 3, 1);
  const combat = makeCombat(boss, [ally1, ally2], { picks: [] });
  combat.round = round;
  const byId = { boss, ally1, ally2 };
  combat.turns = order.map((id) => byId[id]);
  return { boss, ally1, ally2, combat };
}
const pick = { type: 'npcSelf', family: 'hearCommandQuickened', itemId: 'bc1', targetId: null };
const created = (c) => c.actor.createEmbeddedDocuments.mock.calls.map((call) => call[1][0]);

describe('applyNpcHearCommandQuickened (#1772)', () => {
  it('gives each ogre ally one effect with the flag, the right round and an origin context', async () => {
    const { boss, ally1, ally2, combat } = setup();
    const result = await executeNpcSelfCandidate(combat, boss, pick);
    expect(result.performed).toBe(true);
    const [e1] = created(ally1);
    expect(ally1.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(ally2.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(e1.flags[MODULE_ID].restrictedQuickened).toEqual({ restrictTo: ['step', 'stride'], round: 4 });
    expect(e1.flags[MODULE_ID].agentSelfEffect).toBe(true);
    expect(e1.system.context.origin.actor).toBe('Actor.boss');
    expect(e1.system.context.target.actor).toBe('Actor.ally1');
    expect(boss.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it('#3445: an ally troop gets the effect on every one of its segment actors (live shape: otherSegments), the boss on none', async () => {
    const { boss, ally1, combat } = setup();
    ally1.actor.system.traits.value.push('troop');
    const seg = { id: 'ally1b', uuid: 'Scene.s.Token.x.Actor.ally1b', type: 'npc', system: { traits: { value: ['troop'] } }, itemTypes: { effect: [] }, createEmbeddedDocuments: vi.fn(async function (_t, src) { const docs = (src ?? []).map((x, i) => ({ ...x, id: `s${i}` })); this?.itemTypes?.effect?.push?.(...docs); return docs; }) };
    ally1.actor.otherSegments = [seg];
    ally1.tokens = [ally1.token];
    expect((await executeNpcSelfCandidate(combat, boss, pick)).performed).toBe(true);
    expect(seg.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(seg.createEmbeddedDocuments.mock.calls[0][1][0].flags[MODULE_ID].restrictedQuickened).toBeTruthy();
    expect(boss.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it('an ally acting later this round gets the current round, one acting earlier gets round + 1', async () => {
    const { boss, ally1, ally2, combat } = setup({ order: ['ally1', 'boss', 'ally2'], round: 3 });
    await executeNpcSelfCandidate(combat, boss, pick);
    expect(created(ally1)[0].flags[MODULE_ID].restrictedQuickened.round).toBe(4);
    expect(created(ally2)[0].flags[MODULE_ID].restrictedQuickened.round).toBe(3);
  });

  it('one failing creation still buffs the other and reports a GM note', async () => {
    const { boss, ally1, ally2, combat } = setup();
    ally1.actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error('boom'); });
    const result = await executeNpcSelfCandidate(combat, boss, pick);
    expect(result.performed).toBe(true);
    expect(ally2.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(result.gmNote).toMatch(/ally1/);
  });

  it('spends nothing when no target qualifies at execution time', async () => {
    const { boss, ally1, ally2, combat } = setup();
    ally1.token.x = 40 * 100;
    ally2.token.x = 40 * 100;
    expect(await executeNpcSelfCandidate(combat, boss, pick)).toEqual({ performed: false });
    expect(ally1.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

describe('restrictedQuickenedSource', () => {
  it('grants Quickened and nothing else', () => {
    const src = restrictedQuickenedSource({ name: 'Ogre Boss', abilityName: 'Bellowing Command', restrictTo: ['step', 'stride'], round: 4 });
    expect(src.type).toBe('effect');
    expect(src.system.rules).toEqual([{ key: 'GrantItem', uuid: 'Compendium.pf2e.conditionitems.Item.nlCjDvLMf2EkV2dl', inMemoryOnly: true }]);
    expect(src.system.duration).toEqual({ value: 1, unit: 'rounds', expiry: 'turn-end', sustained: false });
    expect(src.flags[MODULE_ID]).toEqual({ agentSelfEffect: true, endsWithCombat: true, restrictedQuickened: { restrictTo: ['step', 'stride'], round: 4 } });
    expect(src.name).toContain('Bellowing Command');
  });
});
