// tests/steal-knowledge-partner.test.mjs
import { describe, it, expect, vi } from 'vitest';
import { removeStealKnowledgePartner } from '../scripts/save-outcome-effects.mjs';
import { handleStealKnowledgePartnerDeleted } from '../scripts/dungeon-combat.mjs';

// #1609: the Steal Knowledge pair is removed together.
const MODULE = 'pf2e-dungeon-crawl';
const fx = (role, useId, extra = {}) => ({
  id: `${role}-${useId}`,
  flags: { [MODULE]: { stealKnowledge: { useId, role, skill: 'stealth', sourceActorUuid: 'Actor.dragon', targetActorUuid: 'Actor.pc' } } },
  delete: vi.fn(async () => {}),
  ...extra,
});
const actorWith = (effects) => ({ itemTypes: { effect: effects } });

describe('removeStealKnowledgePartner (#1609)', () => {
  it('deleting the target effect deletes the dragon effect of the same use', async () => {
    const t = fx('target', 'u1');
    const d = fx('source', 'u1');
    const other = fx('source', 'u2');
    const fromUuid = vi.fn(async (uuid) => (uuid === 'Actor.dragon' ? actorWith([d, other]) : actorWith([t])));
    expect(await removeStealKnowledgePartner(t, { fromUuid })).toBe(true);
    expect(d.delete).toHaveBeenCalledTimes(1);
    expect(other.delete).not.toHaveBeenCalled();
    expect(t.delete).not.toHaveBeenCalled();
  });

  it('deleting the dragon effect deletes the target effect', async () => {
    const t = fx('target', 'u1');
    const d = fx('source', 'u1');
    const fromUuid = vi.fn(async (uuid) => (uuid === 'Actor.pc' ? actorWith([t]) : actorWith([d])));
    expect(await removeStealKnowledgePartner(d, { fromUuid })).toBe(true);
    expect(t.delete).toHaveBeenCalledTimes(1);
  });

  it('tolerates a partner that is already gone, and never throws', async () => {
    const t = fx('target', 'u1');
    expect(await removeStealKnowledgePartner(t, { fromUuid: async () => actorWith([]) })).toBe(false);
    expect(await removeStealKnowledgePartner(t, { fromUuid: async () => null })).toBe(false);
    expect(await removeStealKnowledgePartner(t, { fromUuid: async () => { throw new Error('boom'); } })).toBe(false);
    const d = fx('source', 'u1', { delete: vi.fn(async () => { throw new Error('gone'); }) });
    expect(await removeStealKnowledgePartner(t, { fromUuid: async () => actorWith([d]) })).toBe(false);
  });

  it('does nothing for an effect without the flag', async () => {
    const fromUuid = vi.fn();
    expect(await removeStealKnowledgePartner({ id: 'x', flags: {}, system: {} }, { fromUuid })).toBe(false);
    expect(fromUuid).not.toHaveBeenCalled();
  });

  it('does not recurse: the partner deletion firing its own hook finds nothing left to delete', async () => {
    const t = fx('target', 'u1');
    const d = fx('source', 'u1');
    const live = { pc: [t], dragon: [d] };
    const deps = { fromUuid: async (uuid) => actorWith(uuid === 'Actor.dragon' ? live.dragon : live.pc) };
    // Foundry fires deleteItem for the deleted item and for its partner.
    d.delete = vi.fn(async () => {
      live.dragon.splice(0, 1);
      await removeStealKnowledgePartner(d, deps);
    });
    live.pc.splice(0, 1); // the target's effect is already deleted when its hook fires
    expect(await removeStealKnowledgePartner(t, deps)).toBe(true);
    expect(d.delete).toHaveBeenCalledTimes(1);
    expect(t.delete).not.toHaveBeenCalled();
  });
});

describe('handleStealKnowledgePartnerDeleted (#1609)', () => {
  it('only the active GM client acts', async () => {
    const t = fx('target', 'u1');
    const d = fx('source', 'u1');
    globalThis.fromUuid = vi.fn(async () => actorWith([d]));
    globalThis.game = { users: { activeGM: { isSelf: false } }, user: { isGM: false } };
    await handleStealKnowledgePartnerDeleted(t);
    expect(d.delete).not.toHaveBeenCalled();
    globalThis.game = { users: { activeGM: { isSelf: true } }, user: { isGM: true } };
    await handleStealKnowledgePartnerDeleted(t);
    expect(d.delete).toHaveBeenCalledTimes(1);
  });
});
