import { describe, it, expect } from 'vitest';
import {
  validateInhabitTable, inhabitEntryFor, corpseFitsInhabit, readInhabiting, isInhabiting, huskRecord, INHABIT_FLAG,
} from '../scripts/inhabit-body.mjs';

// #1674: the pure inhabited-body state, table validation and corpse fit.
const MODULE = 'pf2e-dungeon-crawl';
const body = { key: 'inhabit-a', ability: 'inhabit', name: 'Inhabit Body', descriptionHash: '000f032c7be4c7', kind: 'body', option: 'inhabit-body', maxAgeSeconds: 604800, dropStrike: 'Bite', reviewer: 'reviewed against the pf2e 8.7.2 text' };
const centaur = { ...body, key: 'inhabit-c', name: 'Inhabit Centaur Body', descriptionHash: '118985e509ac48', kind: 'centaur', option: 'inhabit-centaur', maxAgeSeconds: null, dropStrike: 'Jaws' };
const abandon = { key: 'abandon-a', ability: 'abandon', name: 'Abandon Body', descriptionHash: '0445f3c00d9eda', kind: 'body', heal: 10, reviewer: 'reviewed against the pf2e 8.7.2 text' };

describe('validateInhabitTable', () => {
  it('accepts well-formed inhabit and abandon entries', () => {
    const res = validateInhabitTable({ version: 1, entries: [body, centaur, abandon] });
    expect(res.problems).toEqual([]);
    expect(res.entries).toHaveLength(3);
  });
  it('rejects an unknown kind, a missing hash and heal on an inhabit entry, keeping the rest', () => {
    const res = validateInhabitTable({ version: 1, entries: [
      { ...body, key: 'a', kind: 'fish' },
      { ...body, key: 'b', descriptionHash: undefined },
      { ...body, key: 'c', heal: 10 },
      { ...abandon, key: 'd', maxAgeSeconds: 5 },
      { ...abandon, key: 'e', heal: 0 },
      abandon,
    ] });
    expect(res.entries.map((e) => e.key)).toEqual(['abandon-a']);
    expect(res.problems).toHaveLength(5);
  });
  it('rejects duplicates and non-objects', () => {
    expect(validateInhabitTable({ entries: [abandon, abandon] }).entries).toHaveLength(1);
    expect(validateInhabitTable(null).problems.length).toBeGreaterThan(0);
  });
});

describe('inhabitEntryFor', () => {
  it('an unreadable item never matches', () => {
    expect(inhabitEntryFor(null, [body])).toBeNull();
    expect(inhabitEntryFor({ name: 'Inhabit Body', system: { description: { value: '<p>other text</p>' } } }, [body])).toBeNull();
  });
});

describe('corpseFitsInhabit', () => {
  const now = 1_000_000;
  const rec = (extra = {}) => ({ diedAtWorldTime: now - 60, size: 'med', traits: ['human', 'humanoid'], name: 'Bob', ...extra });
  it('accepts a fresh Medium humanoid for the body kind', () => {
    expect(corpseFitsInhabit(rec(), body, { now })).toBe(true);
  });
  it('honours the one week limit inclusively and refuses one second more', () => {
    expect(corpseFitsInhabit(rec({ diedAtWorldTime: now - 604800 }), body, { now })).toBe(true);
    expect(corpseFitsInhabit(rec({ diedAtWorldTime: now - 604801 }), body, { now })).toBe(false);
  });
  it('a null limit means any age', () => {
    expect(corpseFitsInhabit(rec({ diedAtWorldTime: now - 99_999_999 }), { ...body, maxAgeSeconds: null }, { now })).toBe(true);
  });
  it('refuses a Large corpse, a non-humanoid and a centaur for the body kind', () => {
    expect(corpseFitsInhabit(rec({ size: 'lg' }), body, { now })).toBe(false);
    expect(corpseFitsInhabit(rec({ traits: ['beast'] }), body, { now })).toBe(false);
    expect(corpseFitsInhabit(rec({ size: 'lg', traits: ['centaur', 'beast'] }), body, { now })).toBe(false);
  });
  it('the centaur kind needs a centaur trait, any size', () => {
    expect(corpseFitsInhabit(rec({ size: 'lg', traits: ['centaur', 'beast'] }), centaur, { now })).toBe(true);
    expect(corpseFitsInhabit(rec(), centaur, { now })).toBe(false);
  });
  it('refuses a husk, an already inhabited corpse and an unreadable clock', () => {
    expect(corpseFitsInhabit(rec({ husk: true }), body, { now })).toBe(false);
    expect(corpseFitsInhabit(rec({ inhabitedBy: 'Actor.x' }), body, { now })).toBe(false);
    expect(corpseFitsInhabit(rec(), body, { now: NaN })).toBe(false);
    expect(corpseFitsInhabit(null, body, { now })).toBe(false);
  });
});

describe('readInhabiting / isInhabiting', () => {
  const actorWith = (value) => ({ getFlag: (m, k) => (m === MODULE && k === INHABIT_FLAG ? value : undefined) });
  const good = { tokenId: 't1', name: 'Bob', kind: 'body', option: 'inhabit-body' };
  it('reads a valid record', () => {
    expect(readInhabiting(actorWith(good))).toEqual(good);
  });
  it('malformed or absent reads as null', () => {
    expect(readInhabiting(actorWith(undefined))).toBeNull();
    expect(readInhabiting(actorWith({ ...good, kind: 'x' }))).toBeNull();
    expect(readInhabiting(actorWith({ ...good, tokenId: '' }))).toBeNull();
    expect(readInhabiting(actorWith('str'))).toBeNull();
    expect(readInhabiting(null)).toBeNull();
  });
  it('isInhabiting checks the kind, or any kind when none is given', () => {
    const a = actorWith(good);
    expect(isInhabiting(a, 'body')).toBe(true);
    expect(isInhabiting(a, 'centaur')).toBe(false);
    expect(isInhabiting(a)).toBe(true);
    expect(isInhabiting(actorWith(undefined))).toBe(false);
  });
});

describe('huskRecord', () => {
  it('marks a copy as a husk and clears the inhabited mark', () => {
    const r = { diedAtWorldTime: 1, inhabitedBy: 'Actor.x' };
    const h = huskRecord(r);
    expect(h).toMatchObject({ diedAtWorldTime: 1, husk: true });
    expect(h.inhabitedBy).toBeUndefined();
    expect(r.husk).toBeUndefined();
  });
});
