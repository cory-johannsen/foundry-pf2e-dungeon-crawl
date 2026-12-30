// #2088 Task 1: who damaged a creature, copied to its corpse as helpedKillBy.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { withDamager, buildCorpseRecord, writeCorpseRecord, corpsesNear } from '../scripts/corpses.mjs';
import { foundrySetFlag } from './helpers/foundry-flag-store.mjs';

const MODULE = 'pf2e-dungeon-crawl';
const corpseToken = (id, record) => ({ id, x: 0, y: 0, getFlag: (m, k) => (m === MODULE && k === 'corpse' ? record : undefined) });
const rec = (extra = {}) => ({ diedAtWorldTime: 100, x: 0, y: 0, traits: [], consumedBy: [], ...extra });

describe('withDamager (#2088)', () => {
  it('adds the attacker to the target list', () => {
    expect(withDamager({}, 'tgt1', 'atk1')).toEqual({ tgt1: ['atk1'] });
    expect(withDamager({ tgt1: ['atk1'] }, 'tgt1', 'atk2')).toEqual({ tgt1: ['atk1', 'atk2'] });
  });
  it('de-duplicates and never mutates its input', () => {
    const before = { tgt1: ['atk1'] };
    const out = withDamager(before, 'tgt1', 'atk1');
    expect(out).toEqual({ tgt1: ['atk1'] });
    withDamager(before, 'tgt1', 'atk2');
    expect(before).toEqual({ tgt1: ['atk1'] });
    expect(withDamager(undefined, 't', 'a')).toEqual({ t: ['a'] });
  });
  it('ignores a missing id', () => {
    expect(withDamager({ a: ['b'] }, null, 'x')).toEqual({ a: ['b'] });
    expect(withDamager({ a: ['b'] }, 'a', undefined)).toEqual({ a: ['b'] });
  });
});

describe('buildCorpseRecord helpedKillBy (#2088)', () => {
  it('stores the list, empty when unknown', () => {
    const c = { actor: { name: 'Goblin', system: { traits: { value: [] } } }, token: {} };
    expect(buildCorpseRecord(c, { now: 1, helpedKillBy: ['a1', 'a2'] }).helpedKillBy).toEqual(['a1', 'a2']);
    expect(buildCorpseRecord(c, { now: 1 }).helpedKillBy).toEqual([]);
  });
});

describe('writeCorpseRecord copies the damagers (#2088)', () => {
  afterEach(() => { delete globalThis.game; });
  it('copies the target combatant list from the combat flag (Foundry-faithful store)', async () => {
    const combatFlags = {};
    foundrySetFlag(combatFlags, 'damagers', { tgt1: ['redcap1', 'ally2'] });
    const tokenFlags = {};
    globalThis.game = { time: { worldTime: 500 } };
    const combatant = {
      id: 'tgt1',
      parent: { round: 2, getFlag: (m, k) => (m === MODULE ? combatFlags[k] : undefined) },
      actor: { type: 'npc', name: 'Goblin', system: { traits: { value: [] } } },
      token: { getFlag: (m, k) => tokenFlags[k], setFlag: async (m, k, v) => { tokenFlags[k] = v; } },
    };
    expect(await writeCorpseRecord(combatant)).toBe(true);
    expect(tokenFlags.corpse.helpedKillBy).toEqual(['redcap1', 'ally2']);
  });
  it('writes an empty list when the combat has no record, or the flag read throws', async () => {
    globalThis.game = { time: { worldTime: 500 } };
    const tokenFlags = {};
    const token = { getFlag: (m, k) => tokenFlags[k], setFlag: async (m, k, v) => { tokenFlags[k] = v; } };
    const mk = (parent) => ({ id: 't', parent, actor: { type: 'npc', system: { traits: { value: [] } } }, token });
    await writeCorpseRecord(mk({ getFlag: () => undefined }));
    expect(tokenFlags.corpse.helpedKillBy).toEqual([]);
    delete tokenFlags.corpse;
    await writeCorpseRecord(mk({ getFlag: () => { throw new Error('x'); } }));
    expect(tokenFlags.corpse.helpedKillBy).toEqual([]);
  });
});

describe('corpsesNear helpedKillBy filter (#2088)', () => {
  const run = (tokens) => corpsesNear(tokens, { x: 0, y: 0 }, { adjacent: true, maxAgeSeconds: 60, now: 130, helpedKillBy: 'me' }).map((r) => r.tokenId);
  it('keeps a record listing the id, drops one without it or without a list', () => {
    const tokens = [
      corpseToken('yes', rec({ helpedKillBy: ['other', 'me'] })),
      corpseToken('no', rec({ helpedKillBy: ['other'] })),
      corpseToken('none', rec()),
      corpseToken('empty', rec({ helpedKillBy: [] })),
    ];
    expect(run(tokens)).toEqual(['yes']);
  });
  it('is not applied when the option is absent', () => {
    expect(corpsesNear([corpseToken('c', rec())], { x: 0, y: 0 }, { adjacent: true, maxAgeSeconds: 60, now: 130 })).toHaveLength(1);
  });
});

describe('writeCorpseRecord skips a token already deleted from its scene (#4370)', () => {
  const mk = (inScene) => {
    const setFlag = vi.fn(async () => {});
    return { setFlag, combatant: { id: 'c', actor: { type: 'npc', name: 'x' }, parent: { getFlag: () => undefined }, token: { id: 't', getFlag: () => undefined, setFlag, parent: { tokens: { has: () => inScene } } } } };
  };
  it('no write once the scene no longer holds the token', async () => {
    globalThis.game = { time: { worldTime: 5 } };
    const { setFlag, combatant } = mk(false);
    expect(await writeCorpseRecord(combatant)).toBe(false);
    expect(setFlag).not.toHaveBeenCalled();
  });
  it('writes while the scene holds it', async () => {
    globalThis.game = { time: { worldTime: 5 } };
    const { setFlag, combatant } = mk(true);
    expect(await writeCorpseRecord(combatant)).toBe(true);
    expect(setFlag).toHaveBeenCalledTimes(1);
  });
});
