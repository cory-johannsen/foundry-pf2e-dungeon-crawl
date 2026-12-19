import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { executeNpcSelfCandidate } from '../scripts/dungeon-combat.mjs';
import { readCorpseRecord, corpsesNear } from '../scripts/corpses.mjs';
import { realItem, corpseToken, rec, scene, installGlobals, cleanup, MODULE } from './helpers/inhabit-harness.mjs';
import { mergingFlagStore } from './helpers/merging-flag-store.mjs';

// #2137: Abandon husks the corpse through a flag write that MERGES (Foundry), so the dropped `inhabitedBy` key must be removed with a -= marker.
let state;
beforeEach(() => { state = installGlobals(); });
afterEach(cleanup);

/** The harness corpse token, with getFlag/setFlag replaced by Foundry-faithful merging flag storage (live shape: token.flags[MODULE].corpse plain object). */
function mergingCorpse(record) {
  const token = corpseToken('c', 100, 0, record);
  const store = mergingFlagStore({ [MODULE]: { corpse: record } });
  token.getFlag = (m, k) => store.getFlag(m, k);
  token.setFlag = async (m, k, v) => store.setFlag(m, k, v);
  Object.defineProperty(token, 'flag', { get: () => store.getFlag(MODULE, 'corpse') });
  return token;
}

describe('Abandon husks the corpse on a merging flag store (#2137)', () => {
  it('the stored corpse flag has husk true and no inhabitedBy, and the corpse reads uninhabited and unusable', async () => {
    const item = realItem('Vermlek', 'abandon');
    const corpse = mergingCorpse(rec(state.worldTime - 60, { inhabitedBy: 'Actor.npc' }));
    const inhabited = { tokenId: 'c', name: 'Bob the Guard', kind: 'body', option: 'inhabit-body' };
    const { combat, combatant } = scene([item], { hp: 10, tokens: [corpse], flag: inhabited, options: ['inhabit-body'] });
    const result = await executeNpcSelfCandidate(combat, combatant, { type: 'npcSelf', itemId: item.id, family: 'abandon', targetId: null });
    expect(result).toMatchObject({ performed: true });
    expect(corpse.flag.husk).toBe(true);
    expect(corpse.flag).not.toHaveProperty('inhabitedBy');
    expect(readCorpseRecord(corpse).inhabitedBy).toBeUndefined();
    expect(corpsesNear([corpse], combatant.token, { adjacent: true, now: state.worldTime })).toEqual([]);
  });
});
