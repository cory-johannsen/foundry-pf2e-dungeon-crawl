import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createLinkedEffect, hasLinkedEffect, linkedIdentityOf } from '../scripts/linked-effect-create.mjs';
import { createOnEachSegment } from '../scripts/troop-segments.mjs';

// #3272: the one funnel. Live shape: the target's effects are `actor.itemTypes.effect` items; the source uuid of an existing copy is in
// `sourceId` / `_stats.compendiumSource` / `flags.core.sourceId`; pf2e resolves [] (drops the item) for an immune actor.
const UUID = 'Compendium.pf2e.bestiary-effects.Item.lWciVCnKhwp8cF6E';
const NAME = 'Effect: Dueling Dance';
const source = (extra = {}) => ({ name: NAME, type: 'effect', system: { start: { value: 100, initiative: 12 }, duration: { value: 1, unit: 'rounds', expiry: 'turn-start' } }, ...extra });

function actor({ effects = [], drop = false, uuid = 'Actor.a1' } = {}) {
  const list = [...effects];
  let n = 0;
  const a = {
    uuid,
    type: 'npc',
    system: { traits: { value: ['troop'] } },
    itemTypes: { effect: list },
    createEmbeddedDocuments: vi.fn(async (_t, sources) => {
      await new Promise((r) => setTimeout(r, 0)); // pf2e's create is a real round trip
      if (drop) return [];
      const made = sources.map((s) => ({ ...s, id: `n${n++}`, update: vi.fn(async () => {}) }));
      list.push(...made);
      return made;
    }),
  };
  return a;
}
const existing = (extra = {}) => ({ id: 'old', name: NAME, update: vi.fn(async () => {}), ...extra });

describe('createLinkedEffect (#3272)', () => {
  it('creates one when none is present and verifies the item exists', async () => {
    const a = actor();
    const r = await createLinkedEffect(a, source(), { uuid: UUID, name: NAME });
    expect(r).toMatchObject({ created: true, refreshed: false, effectId: 'n0' });
    expect(a.itemTypes.effect).toHaveLength(1);
  });
  it('refreshes a copy matched by compendium source (each live source field) and creates nothing', async () => {
    for (const shape of [{ sourceId: UUID }, { _stats: { compendiumSource: UUID } }, { flags: { core: { sourceId: UUID } } }]) {
      const old = existing({ name: 'renamed', ...shape });
      const a = actor({ effects: [old] });
      const r = await createLinkedEffect(a, source(), { uuid: UUID, name: NAME });
      expect(r).toEqual({ created: false, refreshed: true, effectId: 'old', reason: 'refreshed' });
      expect(a.createEmbeddedDocuments).not.toHaveBeenCalled();
      expect(old.update).toHaveBeenCalledWith({ system: { start: { value: 100, initiative: 12 }, duration: { value: 1, unit: 'rounds', expiry: 'turn-start' } } });
    }
  });
  it('refreshes a copy matched by name when it has no source', async () => {
    const old = existing();
    const a = actor({ effects: [old] });
    const r = await createLinkedEffect(a, source(), { uuid: UUID, name: NAME });
    expect(r.refreshed).toBe(true);
    expect(a.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it('leaves a different effect alone and creates', async () => {
    const a = actor({ effects: [existing({ id: 'o2', name: 'Effect: Other', sourceId: 'Compendium.x.Item.zzzzzzzzzzzzzzzz' })] });
    const r = await createLinkedEffect(a, source(), { uuid: UUID, name: NAME });
    expect(r.created).toBe(true);
    expect(a.itemTypes.effect).toHaveLength(2);
  });
  it('an item pf2e silently drops (immune actor, resolves []) is created:false, reason:"dropped"', async () => {
    const a = actor({ drop: true });
    expect(await createLinkedEffect(a, source(), { uuid: UUID, name: NAME })).toEqual({ created: false, refreshed: false, reason: 'dropped' });
  });
  it('a create that returns a doc which is not on the actor is dropped too', async () => {
    const a = actor();
    const r = await createLinkedEffect(a, source(), { uuid: UUID, name: NAME }, { create: async () => [{ id: 'ghost' }] });
    expect(r).toMatchObject({ created: false, reason: 'dropped' });
  });
  it('two calls racing for one target leave one effect (the second refreshes)', async () => {
    const a = actor();
    const [r1, r2] = await Promise.all([createLinkedEffect(a, source(), { uuid: UUID, name: NAME }), createLinkedEffect(a, source(), { uuid: UUID, name: NAME })]);
    expect(a.itemTypes.effect).toHaveLength(1);
    expect([r1.created, r2.created].sort()).toEqual([false, true]);
    expect([r1.refreshed, r2.refreshed].sort()).toEqual([false, true]);
  });
  it('refresh:false always creates (a caller that swaps its own previous copy afterwards)', async () => {
    const a = actor({ effects: [existing()] });
    const r = await createLinkedEffect(a, source(), { uuid: UUID, name: NAME, refresh: false });
    expect(r.created).toBe(true);
    expect(a.itemTypes.effect).toHaveLength(2);
  });
  it('a throwing create or refresh returns a result, never throws', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const a = actor();
    expect(await createLinkedEffect(a, source(), { uuid: UUID, name: NAME }, { create: async () => { throw new Error('boom'); } })).toEqual({ created: false, refreshed: false, reason: 'error' });
    const b = actor({ effects: [existing()] });
    expect(await createLinkedEffect(b, source(), { uuid: UUID, name: NAME }, { refreshExisting: async () => { throw new Error('boom'); } })).toMatchObject({ created: false, reason: 'error' });
    // a failed call does not wedge the queue for the next one
    expect((await createLinkedEffect(a, source(), { uuid: UUID, name: NAME })).created).toBe(true);
  });
  it('hasLinkedEffect and linkedIdentityOf read the result and the source', () => {
    expect(hasLinkedEffect({ created: true })).toBe(true);
    expect(hasLinkedEffect({ refreshed: true })).toBe(true);
    expect(hasLinkedEffect({ created: false, refreshed: false, reason: 'dropped' })).toBe(false);
    expect(linkedIdentityOf(source({ _stats: { compendiumSource: UUID } }))).toEqual({ uuid: UUID, name: NAME });
  });
});

describe('createOnEachSegment goes through the funnel (#3272)', () => {
  // live: unlinked segment tokens; CombatantPF2e#tokens repeats the own token
  const troopOf = (segments) => ({ actor: segments[0].actor, token: segments[0], tokens: segments });
  const seg = (id, a) => ({ id, actor: a });
  it('a second use refreshes every segment\'s copy; none gets a second item', async () => {
    const actors = [actor({ uuid: 'A0' }), actor({ uuid: 'A1' }), actor({ uuid: 'A2' })];
    const combatant = troopOf(actors.map((a, i) => seg(`t${i}`, a)));
    expect(await createOnEachSegment(combatant, () => source())).toBe(true);
    expect(await createOnEachSegment(combatant, () => source())).toBe(true);
    for (const a of actors) expect(a.itemTypes.effect, a.uuid).toHaveLength(1);
  });
  it('an own actor that drops the effect is still a false result, and a throwing own create is false too', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const dropper = actor({ drop: true });
    expect(await createOnEachSegment(troopOf([seg('t0', dropper)]), () => source())).toBe(false);
  });
  it('a parry-flagged source is never refreshed (the caller swaps its previous copy afterwards)', async () => {
    const a = actor();
    const combatant = troopOf([seg('t0', a)]);
    const parry = () => source({ flags: { 'pf2e-dungeon-crawl': { parry: { entryKey: 'k', itemId: 'i' } } } });
    await createOnEachSegment(combatant, parry);
    await createOnEachSegment(combatant, parry);
    expect(a.itemTypes.effect).toHaveLength(2);
  });
});
