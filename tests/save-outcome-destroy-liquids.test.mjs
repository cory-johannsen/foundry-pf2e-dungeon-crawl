import { describe, it, expect, vi, beforeEach } from 'vitest';
import { applyOutcomeEffects } from '../scripts/save-outcome-effects.mjs';
import { describeOutcomeEffect } from '../scripts/npc-save-outcome-parse.mjs';
import { npcAbilityExcludesTarget } from '../scripts/npc-ability-parse.mjs';

// #1610: the destroyLiquids outcome only QUEUES a creature's at-risk items;
// nothing is deleted here (deletion is the GM-confirmed dialog's alone).

const potion = (id, level, quantity = 1) => ({
  id, name: id, type: 'consumable',
  system: { category: 'potion', traits: { value: ['potion'] }, level: { value: level }, quantity },
});
const scroll = { id: 'sc', name: 'sc', type: 'consumable', system: { category: 'scroll', traits: { value: [] }, level: { value: 1 }, quantity: 1 } };
const makeTarget = (...items) => ({
  id: 'pc1', name: 'Pc',
  actor: { uuid: 'Actor.pc', items, deleteEmbeddedDocuments: vi.fn(async () => {}), createEmbeddedDocuments: vi.fn(async () => {}) },
});
const dragon = { actor: { uuid: 'Actor.dragon', level: 11 }, token: { uuid: 'Token.dragon' } };
const item = { name: 'Corrupt Water', uuid: 'Item.cw' };

beforeEach(() => {
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('destroyLiquids (#1610)', () => {
  it('queues exactly the target\'s at-risk items and deletes nothing', async () => {
    const target = makeTarget(potion('low', 3, 2), potion('equal', 11), scroll);
    const queueDestruction = vi.fn();
    const lines = await applyOutcomeEffects({ combatant: dragon, item, target, dc: 28, queueDestruction }, [{ kind: 'destroyLiquids' }]);
    expect(queueDestruction).toHaveBeenCalledTimes(1);
    expect(queueDestruction).toHaveBeenCalledWith({ target, items: [{ id: 'low', name: 'low', quantity: 2, level: 3 }] });
    expect(lines).toEqual(['1 liquid item(s) at risk']);
    expect(target.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it('without ctx.queueDestruction it throws, is reported "apply by hand", and deletes nothing', async () => {
    const target = makeTarget(potion('low', 3));
    const lines = await applyOutcomeEffects({ combatant: dragon, item, target, dc: 28 }, [{ kind: 'destroyLiquids' }]);
    expect(lines).toEqual([expect.stringContaining('apply by hand')]);
    expect(target.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it('queues nothing for a target with no at-risk items', async () => {
    const target = makeTarget(potion('equal', 11));
    const queueDestruction = vi.fn();
    const lines = await applyOutcomeEffects({ combatant: dragon, item, target, queueDestruction }, [{ kind: 'destroyLiquids' }]);
    expect(queueDestruction).not.toHaveBeenCalled();
    expect(lines).toEqual(['0 liquid item(s) at risk']);
  });

  it('describeOutcomeEffect names the effect', () => {
    expect(describeOutcomeEffect({ kind: 'destroyLiquids' })).toBe('liquid magic and alchemical items below the source\'s level are destroyed (GM confirms)');
  });
});

describe('npcAbilityExcludesTarget requiresAtRiskLiquids (#1610)', () => {
  const descriptor = { targetFilter: { excludeTraits: [], excludeNames: [], livingOnly: false, requiresAtRiskLiquids: true } };
  it('excludes a target with no at-risk items and keeps one with some', () => {
    expect(npcAbilityExcludesTarget(descriptor, makeTarget(potion('equal', 11)).actor, { sourceLevel: 11 })).toBe(true);
    expect(npcAbilityExcludesTarget(descriptor, makeTarget().actor, { sourceLevel: 11 })).toBe(true);
    expect(npcAbilityExcludesTarget(descriptor, makeTarget(potion('low', 3)).actor, { sourceLevel: 11 })).toBe(false);
  });
  it('excludes everyone when the source level is unknown', () => {
    expect(npcAbilityExcludesTarget(descriptor, makeTarget(potion('low', 3)).actor)).toBe(true);
  });
  it('is inert for descriptors without the flag', () => {
    expect(npcAbilityExcludesTarget({ targetFilter: { excludeTraits: [], excludeNames: [], livingOnly: false } }, makeTarget().actor)).toBe(false);
  });
});
