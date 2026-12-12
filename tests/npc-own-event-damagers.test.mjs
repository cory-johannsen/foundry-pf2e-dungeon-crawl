// #2088 Task 1: applyTrackedDamage records the attacker as a damager of the target.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { applyTrackedDamage, beginOwnDamage, withOwnDamage } from '../scripts/npc-own-event.mjs';
import { writeCorpseRecord } from '../scripts/corpses.mjs';
import { foundrySetFlag } from './helpers/foundry-flag-store.mjs';

const MODULE = 'pf2e-dungeon-crawl';

function world({ failWrite = false } = {}) {
  const flags = {};
  const calls = [];
  const combat = {
    round: 1,
    getFlag: (m, k) => (m === MODULE ? flags[k] : undefined),
    setFlag: async (m, k, v) => {
      calls.push(['setFlag', k]);
      if (failWrite) throw new Error('flag write failed');
      foundrySetFlag(flags, k, v);
    },
  };
  const hp = { value: 10, temp: 0 };
  const tokenFlags = {};
  const target = {
    id: 'tgt1', parent: combat, isDefeated: false,
    actor: { id: 'actT', type: 'npc', system: { attributes: { hp }, traits: { value: [] } } },
    token: { getFlag: (m, k) => tokenFlags[k], setFlag: async (m, k, v) => { calls.push(['corpse']); tokenFlags[k] = v; } },
  };
  const attacker = { id: 'atk1', parent: combat, actor: { id: 'actA', type: 'npc', system: { attributes: { hp: { value: 5 } } } } };
  return { combat, flags, calls, hp, target, attacker, tokenFlags };
}

describe('applyTrackedDamage records the damager (#2088)', () => {
  afterEach(() => { delete globalThis.game; });

  it('records the attacker when HP was removed', async () => {
    const w = world();
    const t = beginOwnDamage(w.attacker, w.target);
    await applyTrackedDamage(t, async () => { w.hp.value = 4; });
    expect(w.flags.damagers).toEqual({ tgt1: ['atk1'] });
  });

  it('records before the defeat step, so the killing blow counts in the corpse record', async () => {
    const w = world();
    globalThis.game = { time: { worldTime: 900 } };
    const t = beginOwnDamage(w.attacker, w.target);
    await withOwnDamage(t, async () => {
      await applyTrackedDamage(t, async () => { w.hp.value = 0; });
      await writeCorpseRecord(w.target); // the defeat step
    });
    expect(w.tokenFlags.corpse.helpedKillBy).toEqual(['atk1']);
    expect(w.calls.map((c) => c[0])).toEqual(['setFlag', 'corpse']);
  });

  it('de-duplicates across hits and keeps both attackers', async () => {
    const w = world();
    const other = { ...w.attacker, id: 'atk2' };
    await applyTrackedDamage(beginOwnDamage(w.attacker, w.target), async () => { w.hp.value = 8; });
    await applyTrackedDamage(beginOwnDamage(w.attacker, w.target), async () => { w.hp.value = 6; });
    await applyTrackedDamage(beginOwnDamage(other, w.target), async () => { w.hp.value = 2; });
    expect(w.flags.damagers.tgt1).toEqual(['atk1', 'atk2']);
  });

  it('records nothing when no HP was lost or the attacker is missing', async () => {
    const w = world();
    await applyTrackedDamage(beginOwnDamage(w.attacker, w.target), async () => {});
    await applyTrackedDamage(beginOwnDamage(null, w.target), async () => { w.hp.value = 1; });
    expect(w.calls).toEqual([]);
  });

  it('logs a failing flag write and still returns the damage result', async () => {
    const w = world({ failWrite: true });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const t = beginOwnDamage(w.attacker, w.target);
    const result = await applyTrackedDamage(t, async () => { w.hp.value = 3; return 'dealt'; });
    expect(result).toBe('dealt');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
