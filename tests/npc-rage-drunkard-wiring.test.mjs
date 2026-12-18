import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { computeNpcSelfEntries, executeNpcSelfCandidate, checkRageEnds } from '../scripts/dungeon-combat.mjs';
import { rageScene, installRage, cleanupRage, MODULE } from './helpers/rage-harness.mjs';
import { realDrunkardRage, packsMissing } from './helpers/drunkard-pack-items.mjs';

// #2834: the wiring of the Drunkard's Drunken Rage, through the real vocabulary builder (computeNpcSelfEntries), the real
// dispatcher (executeNpcSelfCandidate), the real requirement evaluator (npcSelfRequirementHolds, via rageDeps) and the
// real end funnel (checkRageEnds -> rageDeps -> the lockout). One test per seam, on the REAL pf2e 8.7.2 pack item.
let state;
beforeEach(() => { state = installRage(); });
afterEach(cleanupRage);

const cand = (item) => ({ type: 'npcSelf', itemId: item.id, family: 'rage', targetId: null });
const rageEntries = async (s) => (await computeNpcSelfEntries(s.combat, s.combatant, 3)).filter((e) => e.family === 'rage');

describe.skipIf(packsMissing)('the Drunkard\'s Drunken Rage is wired end to end', () => {
  it('seam 1 (the table row): the vocabulary builder offers it to a Drunkard, with its numbers in the summary', async () => {
    const item = realDrunkardRage();
    const s = rageScene([item]);
    const out = await rageEntries(s);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ name: 'Drunken Rage', cost: 1, targetId: null, entryKey: 'drunken-rage|drunkard' });
    expect(out[0].summary).toMatch(/6 temporary HP/);
    expect(out[0].summary).toMatch(/-1 AC/);
    expect(out[0].summary).toMatch(/\+4 damage with non-ranged attacks/);
  });

  it('seam 1 (the dispatcher): choosing it gains the marker and 6 temporary HP, and the record names the Drunkard row', async () => {
    const item = realDrunkardRage();
    const s = rageScene([item]);
    const result = await executeNpcSelfCandidate(s.combat, s.combatant, cand(item));
    expect(result.performed).toBe(true);
    expect(s.actor.system.attributes.hp.temp).toBe(6);
    expect(s.actor.effects).toHaveLength(1);
    expect(s.actor.effects[0].flags[MODULE].rage).toMatchObject({ entryKey: 'drunken-rage|drunkard', grantedTo: 6 });
  });

  it('seam 2 (the drunk requirement): a creature the GM marked sober is not offered it and cannot be made to run it', async () => {
    const item = realDrunkardRage();
    const s = rageScene([item]);
    s.flags[MODULE] = { sober: true };
    expect(await rageEntries(s)).toEqual([]);
    expect(await executeNpcSelfCandidate(s.combat, s.combatant, cand(item))).toEqual({ performed: false });
    expect(s.actor.effects).toHaveLength(0);
  });

  it('seam 3 (the end funnel through rageDeps): when the rage ends a one-minute temp HP lockout effect is on the creature', async () => {
    const item = realDrunkardRage();
    const s = rageScene([item]);
    await executeNpcSelfCandidate(s.combat, s.combatant, cand(item));
    state.worldTime += 60;
    expect(await checkRageEnds(s.combat, s.combatant)).toMatchObject({ entryKey: 'drunken-rage|drunkard' });
    const lock = s.actor.effects.filter((e) => e.flags?.[MODULE]?.tempHpLockout);
    expect(lock).toHaveLength(1);
    expect(lock[0].system.duration).toMatchObject({ value: 1, unit: 'minutes' });
  });
});
