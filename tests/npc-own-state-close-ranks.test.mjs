import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { executeNpcSelfCandidate, computeNpcSelfEntries } from '../scripts/dungeon-combat.mjs';
import { setOwnStateTable } from '../scripts/npc-own-state.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';
import { TABLE, MODULE_ID, realItem, world, installEffectDocs } from './helpers/own-state-world.mjs';

// #3047: Close Ranks (Oprak Firestorm Battalion), the real pf2e 8.7.2 item and effect (tests/fixtures/npc-own-state-slice.json).
beforeEach(() => {
  installGlobals();
  installEffectDocs();
  setOwnStateTable(TABLE);
});
afterEach(() => {
  setOwnStateTable(null);
  vi.restoreAllMocks();
});

/** The battalion: one actor with the troop trait; live-shaped: attributes carry hp {value,max,temp} and immunities []. */
function battalion(opts = {}) {
  const item = realItem('Close Ranks');
  const w = world({ items: [item], ...opts });
  w.actor.system.traits.value = ['hobgoblin', 'humanoid', 'troop'];
  w.actor.system.attributes.immunities = [];
  return { w, item };
}
const offered = (w, remaining = 3) => computeNpcSelfEntries(w.combat, w.npc, remaining);

describe('Close Ranks (Oprak Firestorm Battalion)', () => {
  it('is offered as an own-state ability costing 1 action, with no requirement to meet', async () => {
    const { w, item } = battalion();
    const out = await offered(w);
    expect(out).toEqual([expect.objectContaining({ itemId: item.id, name: 'Close Ranks', family: 'ownState', cost: 1 })]);
    expect(out[0].summary).toEqual(expect.any(String));
  });
  it('is offered with a foe adjacent and with none (nothing to check)', async () => {
    expect(await offered(battalion({ foes: [{ id: 'f1', square: 1 }] }).w)).toHaveLength(1);
    expect(await offered(battalion({ foes: [] }).w)).toHaveLength(1);
  });
  it('is not offered with no action left', async () => {
    expect(await offered(battalion().w, 0)).toEqual([]);
  });
  it('is not offered when its text changed (a different descriptionHash)', async () => {
    const { w, item } = battalion();
    item.system.description.value = item.system.description.value.replace('+2 circumstance', '+3 circumstance');
    expect(await offered(w)).toEqual([]);
  });
  it('creates its linked effect: +2 circumstance to AC and Reflex saves, 1 round to the start of the next turn, flagged as an agent self effect', async () => {
    const { w, item } = battalion();
    const [entry] = await offered(w);
    const candidate = { type: 'npcSelf', family: entry.family, itemId: item.id, targetId: null };
    const result = await executeNpcSelfCandidate(w.combat, w.npc, candidate);
    expect(result).toMatchObject({ performed: true, tone: 'success' });
    expect(w.actor.created).toHaveLength(1);
    const [src] = w.actor.created;
    expect(src.system.rules).toEqual([{ key: 'FlatModifier', selector: ['ac', 'reflex'], type: 'circumstance', value: 2 }]);
    expect(src.system.duration).toMatchObject({ unit: 'rounds', value: 1, expiry: 'turn-start' });
    expect(src.flags[MODULE_ID].agentSelfEffect).toBe(true);
    expect(src.flags[MODULE_ID].parry).toBeUndefined();
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
  it('is not re-offered while its effect is on the creature (the offer is the gate; a stale candidate is not re-checked at execution, as for Dueling Dance)', async () => {
    const { w, item } = battalion();
    const [entry] = await offered(w);
    const candidate = { type: 'npcSelf', family: entry.family, itemId: item.id, targetId: null };
    await executeNpcSelfCandidate(w.combat, w.npc, candidate);
    expect(await offered(w)).toEqual([]);
    expect(w.actor.created).toHaveLength(1);
  });
  it('is offered again once the effect is gone (it ended at the start of the next turn)', async () => {
    const { w, item } = battalion();
    const [entry] = await offered(w);
    await executeNpcSelfCandidate(w.combat, w.npc, { type: 'npcSelf', family: entry.family, itemId: item.id, targetId: null });
    w.actor.itemTypes.effect.length = 0;
    expect(await offered(w)).toHaveLength(1);
  });
});
