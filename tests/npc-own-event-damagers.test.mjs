// #2088 Task 1: applyTrackedDamage records the attacker as a damager of the target.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { applyTrackedDamage, beginOwnDamage, withOwnDamage } from '../scripts/npc-own-event.mjs';
import { writeCorpseRecord, corpsesNear } from '../scripts/corpses.mjs';
import { pendingDamagersFor } from '../scripts/pending-damagers.mjs';
import { abortOwnDamage } from '../scripts/npc-own-event.mjs';
import { foundrySetFlag } from './helpers/foundry-flag-store.mjs';

const MODULE = 'pf2e-dungeon-crawl';

function world({ failWrite = false, live = false } = {}) {
  const flags = {};
  const calls = [];
  const combat = {
    id: live ? 'Qx7Lm2Pa9RtYb3Ke' : 'cmb1', // live: an alphanumeric Combat document id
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
    id: live ? 'Zk4Wn8Vd1HsGc6Ju' : 'tgt1', parent: combat, isDefeated: false,
    actor: { id: 'actT', type: 'npc', system: { attributes: { hp }, traits: { value: [] } } },
    token: { getFlag: (m, k) => tokenFlags[k], setFlag: async (m, k, v) => { calls.push(['corpse']); tokenFlags[k] = v; } },
  };
  const attacker = { id: live ? 'Bf5Tq0Yx3NmEa7Ri' : 'atk1', parent: combat, actor: { id: 'actA', type: 'npc', system: { attributes: { hp: { value: 5 } } } } };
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

// #2302: the system's own defeat writes the corpse record INSIDE the damage call, before recordDamager runs.
describe.each([['plain ids', false], ['live-shaped ids', true]])('a defeat applied inside the damage call (#2302), %s', (_n, live) => {
  afterEach(() => { delete globalThis.game; });
  const sysDefeat = (w) => async () => { w.hp.value = 0; await writeCorpseRecord(w.target); };

  it('(a) the killing blow attacker is in helpedKillBy while the damagers flag is still empty', async () => {
    const w = world({ live });
    globalThis.game = { time: { worldTime: 900 } };
    let flagAtWrite = 'unset';
    const t = beginOwnDamage(w.attacker, w.target);
    await applyTrackedDamage(t, async () => { flagAtWrite = w.combat.getFlag(MODULE, 'damagers'); await sysDefeat(w)(); });
    expect(flagAtWrite).toBeUndefined();
    expect(w.tokenFlags.corpse.helpedKillBy).toEqual([w.attacker.id]);
    expect(w.flags.damagers).toEqual({ [w.target.id]: [w.attacker.id] });
    expect(pendingDamagersFor(w.combat.id, w.target.id)).toEqual([]);
  });

  it('(b) a Strike that removes no HP does not credit, and leaves the map empty', async () => {
    const w = world({ live });
    globalThis.game = { time: { worldTime: 900 } };
    const t = beginOwnDamage(w.attacker, w.target);
    await applyTrackedDamage(t, async () => {});
    expect(pendingDamagersFor(w.combat.id, w.target.id)).toEqual([]); // settled without recording
    await writeCorpseRecord(w.target); // the target is defeated some other way afterwards
    expect(w.tokenFlags.corpse.helpedKillBy).toEqual([]);
    expect(w.flags.damagers).toBeUndefined();
    expect(pendingDamagersFor(w.combat.id, w.target.id)).toEqual([]);
  });

  it('(c) a throwing damage call settles the map and rethrows', async () => {
    const w = world({ live });
    const t = beginOwnDamage(w.attacker, w.target);
    expect(pendingDamagersFor(w.combat.id, w.target.id)).toEqual([w.attacker.id]);
    await expect(applyTrackedDamage(t, async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(pendingDamagersFor(w.combat.id, w.target.id)).toEqual([]);
  });

  it('(c2) abortOwnDamage settles a begun-but-never-applied damage', () => {
    const w = world({ live });
    const t = beginOwnDamage(w.attacker, w.target);
    expect(pendingDamagersFor(w.combat.id, w.target.id)).toEqual([w.attacker.id]);
    abortOwnDamage(t);
    expect(pendingDamagersFor(w.combat.id, w.target.id)).toEqual([]);
  });

  it('(d) the module-driven order gives the same ids, no duplicates, first run and second run alike', async () => {
    for (const run of [1, 2]) {
      const w = world({ live });
      globalThis.game = { time: { worldTime: 900 } };
      const t = beginOwnDamage(w.attacker, w.target);
      await withOwnDamage(t, async () => {
        await applyTrackedDamage(t, async () => { w.hp.value = 0; });
        await writeCorpseRecord(w.target);
      });
      expect(w.tokenFlags.corpse.helpedKillBy, `run ${run}`).toEqual([w.attacker.id]);
    }
  });

  it('(d2) an earlier attacker from the flag and the pending killer both appear, flag ids first, no duplicates', async () => {
    const w = world({ live });
    globalThis.game = { time: { worldTime: 900 } };
    const other = { ...w.attacker, id: live ? 'Mn2Cv8Xz5LpQw1Hd' : 'atk2' };
    await applyTrackedDamage(beginOwnDamage(other, w.target), async () => { w.hp.value = 5; });
    await applyTrackedDamage(beginOwnDamage(w.attacker, w.target), sysDefeat(w));
    expect(w.tokenFlags.corpse.helpedKillBy).toEqual([other.id, w.attacker.id]);
    // the same attacker already in the flag is not listed twice
    const w2 = world({ live });
    await applyTrackedDamage(beginOwnDamage(w2.attacker, w2.target), async () => { w2.hp.value = 5; });
    await applyTrackedDamage(beginOwnDamage(w2.attacker, w2.target), sysDefeat(w2));
    expect(w2.tokenFlags.corpse.helpedKillBy).toEqual([w2.attacker.id]);
  });

  it('(g) the pending killer stays listed while the damagers flag write is still in flight (settle only after the record)', async () => {
    const w = world({ live });
    globalThis.game = { time: { worldTime: 900 } };
    const slowSet = w.combat.setFlag;
    w.combat.setFlag = async (...a) => { await writeCorpseRecord(w.target); return slowSet(...a); }; // the un-awaited defeat hook lands mid-write
    await applyTrackedDamage(beginOwnDamage(w.attacker, w.target), async () => { w.hp.value = 0; });
    expect(w.tokenFlags.corpse.helpedKillBy).toEqual([w.attacker.id]);
    expect(pendingDamagersFor(w.combat.id, w.target.id)).toEqual([]);
  });

  it('(e) Blood Soak: the corpse is found for the redcap on the first run (no prior flag)', async () => {
    const w = world({ live });
    globalThis.game = { time: { worldTime: 900 } };
    await applyTrackedDamage(beginOwnDamage(w.attacker, w.target), sysDefeat(w));
    const tok = { id: 'corpseTok', x: 0, y: 0, getFlag: (m, k) => (m === MODULE ? w.tokenFlags[k] : undefined) };
    const found = corpsesNear([tok], { x: 0, y: 0 }, { adjacent: true, maxAgeSeconds: 60, now: 930, helpedKillBy: w.attacker.id });
    expect(found.map((f) => f.tokenId)).toEqual(['corpseTok']);
  });

  it('(f) an unreadable pending map never blocks the corpse', async () => {
    const w = world({ live });
    globalThis.game = { time: { worldTime: 900 } };
    w.target.parent = { ...w.combat, get id() { throw new Error('unreadable'); } };
    expect(await writeCorpseRecord(w.target)).toBe(true);
    expect(w.tokenFlags.corpse.helpedKillBy).toEqual([]);
  });
});
