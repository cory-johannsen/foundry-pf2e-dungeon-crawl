// tests/combatant-transform.test.mjs
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { transformCombatant } from '../scripts/combatant-transform.mjs';

// #1063: the actor swap behind Ravenous Repast.
function makeScene() {
  const ravener = { id: 'actor-ravener', name: 'Ravener', type: 'npc', createEmbeddedDocuments: vi.fn(async (_t, data) => data) };
  const token = {
    id: 'tok1', actorId: 'actor-husk', actorLink: false, x: 300, y: 400,
    update: vi.fn(async function (patch) { if (patch.actorId && patch.actorId !== 'actor-husk') this.actor = ravener; Object.assign(this, patch); }),
    actor: { id: 'actor-husk' },
  };
  const combatant = {
    id: 'cmb1', tokenId: 'tok1', initiative: 21, actorId: 'actor-husk', token, name: 'Ravener Husk',
    update: vi.fn(async function (patch) { Object.assign(this, patch); }),
    get actor() { return token.actor; },
  };
  return { ravener, token, combatant, combat: { id: 'c', combatants: [combatant] } };
}

let warn;
beforeEach(() => {
  warn = vi.fn();
  globalThis.ui = { notifications: { warn } };
  globalThis.game = { users: { activeGM: { isSelf: true } } };
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

describe('transformCombatant (#1063)', () => {
  it('swaps the actor on the token and combatant, keeping id, initiative and position', async () => {
    const { combat, combatant, token, ravener } = makeScene();
    const findActor = vi.fn(async () => ({ actor: ravener }));
    const importActor = vi.fn();
    const out = await transformCombatant(combat, combatant, 'Ravener', { note: '1 Hit Point in their soul ward' }, { findActor, importActor });
    expect(out).toMatchObject({ transformed: true, actor: ravener });
    expect(findActor).toHaveBeenCalledWith('Ravener');
    expect(token.update).toHaveBeenCalledWith({ actorId: 'actor-ravener' });
    expect(combatant.update).toHaveBeenCalledWith({ actorId: 'actor-ravener' });
    expect(combatant).toMatchObject({ id: 'cmb1', tokenId: 'tok1', initiative: 21 });
    expect(token).toMatchObject({ x: 300, y: 400, actorLink: false });
    expect(importActor).not.toHaveBeenCalled();
  });

  it('reuses an existing world copy and imports from the compendium otherwise', async () => {
    const a = makeScene();
    const importActor = vi.fn(async () => a.ravener);
    await transformCombatant(a.combat, a.combatant, 'Ravener', {}, { findActor: async () => ({ packId: 'pf2e.monster-core-2', id: 'xyz' }), importActor });
    expect(importActor).toHaveBeenCalledWith('pf2e.monster-core-2', 'xyz');
    expect(a.token.update).toHaveBeenCalledWith({ actorId: 'actor-ravener' });
  });

  it('adds a module-tagged note effect on the new actor', async () => {
    const { combat, combatant, ravener } = makeScene();
    await transformCombatant(combat, combatant, 'Ravener', { note: '1 Hit Point in their soul ward' }, { findActor: async () => ({ actor: ravener }) });
    expect(ravener.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const [type, [effect]] = ravener.createEmbeddedDocuments.mock.calls[0];
    expect(type).toBe('Item');
    expect(effect).toMatchObject({ type: 'effect', flags: { 'pf2e-dungeon-crawl': { agentSelfEffect: true } }, system: { duration: { unit: 'unlimited' } } });
    expect(effect.system.description.value).toContain('1 Hit Point in their soul ward');
  });

  it('a missing compendium entry: transformed false, nothing updated, GM warned', async () => {
    const { combat, combatant, token } = makeScene();
    const out = await transformCombatant(combat, combatant, 'Ravener', {}, { findActor: async () => null });
    expect(out.transformed).toBe(false);
    expect(out.reason).toMatch(/Ravener/);
    expect(token.update).not.toHaveBeenCalled();
    expect(combatant.update).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('a throwing token update is reported and leaves no partial state', async () => {
    const { combat, combatant, token, ravener } = makeScene();
    token.update.mockImplementation(async () => { throw new Error('denied'); });
    const out = await transformCombatant(combat, combatant, 'Ravener', {}, { findActor: async () => ({ actor: ravener }) });
    expect(out).toMatchObject({ transformed: false });
    expect(out.reason).toMatch(/denied/);
    expect(combatant.update).not.toHaveBeenCalled();
    expect(ravener.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it('a throwing combatant update rolls the token back', async () => {
    const { combat, combatant, token, ravener } = makeScene();
    combatant.update.mockImplementation(async () => { throw new Error('nope'); });
    const out = await transformCombatant(combat, combatant, 'Ravener', {}, { findActor: async () => ({ actor: ravener }) });
    expect(out.transformed).toBe(false);
    expect(token.update).toHaveBeenLastCalledWith({ actorId: 'actor-husk' });
    expect(token.actorId).toBe('actor-husk');
    expect(ravener.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it('a failed note effect does not undo the transformation', async () => {
    const { combat, combatant, ravener } = makeScene();
    ravener.createEmbeddedDocuments.mockImplementation(async () => { throw new Error('no effect'); });
    const out = await transformCombatant(combat, combatant, 'Ravener', { note: 'x' }, { findActor: async () => ({ actor: ravener }) });
    expect(out.transformed).toBe(true);
  });

  it('a combatant with no token is not transformed', async () => {
    const out = await transformCombatant({}, { id: 'x' }, 'Ravener', {}, { findActor: async () => ({ actor: {} }) });
    expect(out.transformed).toBe(false);
  });
});
