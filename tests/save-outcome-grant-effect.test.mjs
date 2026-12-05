// tests/save-outcome-grant-effect.test.mjs
import { describe, it, expect, vi } from 'vitest';
import { applyOutcomeEffects } from '../scripts/save-outcome-effects.mjs';
import { describeOutcomeEffect } from '../scripts/npc-save-outcome-parse.mjs';

// #1102: the grantEffect and dropHeldItems outcome kinds.
const MARK = { kind: 'grantEffect', uuid: 'Compendium.pf2e.bestiary-effects.Item.2TlbtDHEGcFG8NPF', name: "Effect: Venator's Mark" };

function ctxFor({ existing = [], doc } = {}) {
  const created = [];
  const target = {
    name: 'Orc',
    actor: {
      uuid: 'Actor.orc',
      itemTypes: { effect: existing },
      createEmbeddedDocuments: vi.fn(async (_t, [source]) => { const item = { ...source, id: 'e1' }; created.push(item); return [item]; }),
    },
    token: { uuid: 'Token.orc' },
  };
  return {
    created,
    ctx: {
      combatant: { actor: { uuid: 'Actor.venator' }, token: { uuid: 'Token.venator' } },
      item: { uuid: 'Item.mark', name: 'Mark Target' },
      target,
      fromUuid: async () => doc ?? { toObject: () => ({ _id: 'x', name: "Effect: Venator's Mark", system: { rules: [] }, flags: {} }) },
      effectFlags: { sustained: { sourceTokenId: 'tv', abilitySlug: 'mark-target' } },
      effectCreated: vi.fn(),
    },
  };
}

describe('grantEffect (#1102)', () => {
  it('creates the compendium effect on the target with the NPC as origin and the sustain flags', async () => {
    const { ctx, created } = ctxFor();
    const lines = await applyOutcomeEffects(ctx, [MARK]);
    expect(lines).toEqual(['gains Venator\'s Mark']);
    expect(created).toHaveLength(1);
    expect(created[0]._id).toBeUndefined();
    expect(created[0].system.context.origin.actor).toBe('Actor.venator');
    expect(created[0].flags['pf2e-dungeon-crawl']).toMatchObject({ agentSelfEffect: true, sustained: { abilitySlug: 'mark-target' } });
    expect(ctx.effectCreated).toHaveBeenCalledTimes(1);
  });
  it('does not mark a target that already carries the same venator\'s mark', async () => {
    const { ctx, created } = ctxFor({ existing: [{ name: "Effect: Venator's Mark", system: { context: { origin: { actor: 'Actor.venator' } } } }] });
    const lines = await applyOutcomeEffects(ctx, [MARK]);
    expect(lines[0]).toContain('already');
    expect(created).toHaveLength(0);
  });
  it('a missing compendium item is reported for the GM to do by hand', async () => {
    const { ctx } = ctxFor({ doc: {} });
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const lines = await applyOutcomeEffects(ctx, [MARK]);
    err.mockRestore();
    expect(lines[0]).toContain('apply by hand');
  });
});

describe('dropHeldItems (#1102)', () => {
  it('delegates to the caller, or says to do it by hand', async () => {
    const drop = vi.fn(async () => 'drops 1 item');
    expect(await applyOutcomeEffects({ dropHeldItems: drop }, [{ kind: 'dropHeldItems' }])).toEqual(['drops 1 item']);
    expect((await applyOutcomeEffects({}, [{ kind: 'dropHeldItems' }]))[0]).toContain('apply by hand');
    expect(describeOutcomeEffect({ kind: 'dropHeldItems' })).toContain('drops');
  });
});
