// tests/corpses.test.mjs
import { describe, it, expect, vi, afterEach } from 'vitest';
import { corpsesNear, isConsumedBy, markConsumed, NON_FLESH_TRAITS, writeCorpseRecord, buildCorpseRecord, describeCorpseAge, corpseCreatureType, corpseDisplayName } from '../scripts/corpses.mjs';

const MODULE = 'pf2e-dungeon-crawl';
const corpseToken = (id, x, y, record) => ({ id, x, y, getFlag: (m, k) => (m === MODULE && k === 'corpse' ? record : undefined) });
const rec = (diedAtWorldTime, extra = {}) => ({ diedAtWorldTime, x: 0, y: 0, traits: [], consumedBy: [], ...extra });

describe('corpsesNear (#982)', () => {
  it('returns a corpse within one square (Chebyshev) and within the age window', () => {
    const near = corpseToken('c1', 100, 0, rec(1000));
    const far = corpseToken('c2', 300, 0, rec(1000));
    const diagonal = corpseToken('c3', 100, 100, rec(1200));
    const result = corpsesNear([near, far, diagonal], { x: 0, y: 0 }, { adjacent: true, maxAgeSeconds: 3600, now: 1500 });
    // youngest first
    expect(result.map((r) => r.tokenId)).toEqual(['c3', 'c1']);
    expect(result[1].age).toBe(500);
  });

  it('is footprint-aware: a Large (2x2) corpse is adjacent by its nearest edge', () => {
    const large = { ...corpseToken('big', 200, 0, rec(0)), width: 2, height: 2 };
    expect(corpsesNear([large], { x: 100, y: 0 }, { adjacent: true, maxAgeSeconds: 3600, now: 10 })).toHaveLength(1);
    expect(corpsesNear([large], { x: 0, y: 0 }, { adjacent: true, maxAgeSeconds: 3600, now: 10 })).toHaveLength(0);
    expect(corpsesNear([large], { x: 400, y: 100 }, { adjacent: true, maxAgeSeconds: 3600, now: 10 })).toHaveLength(1);
  });

  it('closed age interval: exactly at the limit is in, one second over is out (Review Focus)', () => {
    const at = (diedAt) => [corpseToken('c', 0, 0, rec(diedAt))];
    const opts = { adjacent: true, maxAgeSeconds: 3600, now: 4600 };
    expect(corpsesNear(at(1000), { x: 0, y: 0 }, opts)).toHaveLength(1);
    expect(corpsesNear(at(999), { x: 0, y: 0 }, opts)).toHaveLength(0);
  });

  it('excludes no-record, malformed, future-dated and non-flesh corpses; unreadable clock is never fresh', () => {
    const tokens = [
      { id: 'a', getFlag: () => undefined },
      corpseToken('b', 0, 0, { x: 0, y: 0 }),
      corpseToken('c', 0, 0, rec(5000)),
      corpseToken('d', 0, 0, rec(0, { traits: ['construct'] })),
    ];
    expect(corpsesNear(tokens, { x: 0, y: 0 }, { adjacent: true, maxAgeSeconds: 3600, now: 10 })).toEqual([]);
    expect(NON_FLESH_TRAITS.has('construct')).toBe(true);
    expect(corpsesNear([corpseToken('e', 0, 0, rec(0))], { x: 0, y: 0 }, { adjacent: true, maxAgeSeconds: 3600, now: undefined })).toEqual([]);
  });

  it('supports withinFeet', () => {
    const t = corpseToken('c', 300, 0, rec(0));
    expect(corpsesNear([t], { x: 0, y: 0 }, { withinFeet: 10, maxAgeSeconds: 60, now: 1 })).toHaveLength(0);
    expect(corpsesNear([t], { x: 0, y: 0 }, { withinFeet: 15, maxAgeSeconds: 60, now: 1 })).toHaveLength(1);
  });
});

describe('isConsumedBy / markConsumed (#982)', () => {
  it('scopes once-per-corpse per (eater, ability), not globally (Review Focus)', () => {
    let record = { consumedBy: [] };
    record = markConsumed(record, 'Actor.ghoul1', 'consume-flesh');
    expect(isConsumedBy(record, 'Actor.ghoul1', 'consume-flesh')).toBe(true);
    expect(isConsumedBy(record, 'Actor.ghoul2', 'consume-flesh')).toBe(false);
    expect(isConsumedBy(record, 'Actor.ghoul1', 'some-other-ability')).toBe(false);
    expect(markConsumed(record, 'Actor.ghoul1', 'consume-flesh').consumedBy).toHaveLength(1);
  });
});

describe('writeCorpseRecord (#982)', () => {
  afterEach(() => {
    delete globalThis.game;
  });

  it('writes a record with death time, position and creature data', async () => {
    const setFlag = vi.fn();
    const combatant = {
      actor: { type: 'npc', name: 'Goblin Warrior', system: { details: { level: { value: 1 } }, traits: { value: ['goblin', 'humanoid'], size: { value: 'sm' } } } },
      token: { x: 1200, y: 1500, getFlag: () => undefined, setFlag },
    };
    globalThis.game = { time: { worldTime: 1840 }, combat: { round: 3 } };
    expect(await writeCorpseRecord(combatant)).toBe(true);
    expect(setFlag).toHaveBeenCalledWith(MODULE, 'corpse', {
      diedAtWorldTime: 1840, round: 3, x: 1200, y: 1500, name: 'Goblin Warrior', level: 1, size: 'sm', traits: ['goblin', 'humanoid'], consumedBy: [], pc: false, creatureType: 'humanoid', helpedKillBy: [],
    });
  });

  it('is idempotent and never overwrites an existing record', async () => {
    const setFlag = vi.fn();
    globalThis.game = { time: { worldTime: 5 } };
    await writeCorpseRecord({ actor: { type: 'npc' }, token: { getFlag: () => ({ diedAtWorldTime: 100 }), setFlag } });
    expect(setFlag).not.toHaveBeenCalled();
  });

  it('never writes for a party character or without a readable clock (Review Focus)', async () => {
    const setFlag = vi.fn();
    globalThis.game = { time: { worldTime: 5 } };
    await writeCorpseRecord({ actor: { type: 'character' }, token: { getFlag: () => undefined, setFlag } });
    globalThis.game = { time: {} };
    await writeCorpseRecord({ actor: { type: 'npc' }, token: { getFlag: () => undefined, setFlag } });
    expect(setFlag).not.toHaveBeenCalled();
  });

  it('swallows a failed write', async () => {
    globalThis.game = { time: { worldTime: 5 } };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const setFlag = vi.fn().mockRejectedValue(new Error('boom'));
    expect(await writeCorpseRecord({ actor: { type: 'npc' }, token: { getFlag: () => undefined, setFlag } })).toBe(false);
    warn.mockRestore();
  });
});

describe('describeCorpseAge / buildCorpseRecord (#982)', () => {
  it('describes ages', () => {
    expect(describeCorpseAge(30)).toBe('just now');
    expect(describeCorpseAge(120)).toBe('2 minutes ago');
    expect(describeCorpseAge(3600)).toBe('1 hour ago');
  });
  it('buildCorpseRecord tolerates a bare actor', () => {
    expect(buildCorpseRecord({ actor: { name: 'X' }, token: {} }, { now: 1 })).toMatchObject({ diedAtWorldTime: 1, name: 'X', consumedBy: [] });
  });
});

describe('PC-aware records (#1065)', () => {
  const combatant = (type, traits) => ({ actor: { type, name: 'Seoni', system: { traits: { value: traits } }, traits: [] }, token: { x: 0, y: 0 } });
  it('character record has pc true and creatureType humanoid', () => {
    const r = buildCorpseRecord(combatant('character', ['human', 'humanoid']), { now: 5 });
    expect(r.pc).toBe(true);
    expect(r.creatureType).toBe('humanoid');
  });
  it('npc record has pc false', () => {
    expect(buildCorpseRecord(combatant('npc', ['ghoul', 'undead']), { now: 5 })).toMatchObject({ pc: false, creatureType: 'undead' });
  });
  it('corpseCreatureType picks the first known type or null', () => {
    expect(corpseCreatureType(['elf', 'humanoid'])).toBe('humanoid');
    expect(corpseCreatureType(['elf'])).toBeNull();
  });
  it('corpseDisplayName marks fallen party members only', () => {
    expect(corpseDisplayName({ record: { name: 'Seoni', pc: true } })).toBe('Seoni (a fallen party member)');
    expect(corpseDisplayName({ record: { name: 'Ghoul' } })).toBe('Ghoul');
    expect(corpseDisplayName({ record: {} })).toBe('creature');
  });
});
