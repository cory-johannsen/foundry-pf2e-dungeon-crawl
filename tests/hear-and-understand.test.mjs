// tests/hear-and-understand.test.mjs
import { describe, it, expect } from 'vitest';
import { hearsAndUnderstands, parseTelepathyRangeFeet, isOgre, isEvil } from '../scripts/hear-and-understand.mjs';

const base = {
  distanceFeet: 30,
  rangeFeet: 60,
  userSilenced: false,
  userLanguages: ['common', 'jotun'],
  allyDeafened: false,
  allyLanguages: ['Jotun'],
};

describe('hearsAndUnderstands (#1772)', () => {
  it('qualifies in range with a shared language', () => {
    expect(hearsAndUnderstands(base)).toBe(true);
  });
  it('is range-inclusive at 60 and excludes 61', () => {
    expect(hearsAndUnderstands({ ...base, distanceFeet: 60 })).toBe(true);
    expect(hearsAndUnderstands({ ...base, distanceFeet: 61 })).toBe(false);
  });
  it('excludes a Deafened ally and an unreadable Deafened state', () => {
    expect(hearsAndUnderstands({ ...base, allyDeafened: true })).toBe(false);
    expect(hearsAndUnderstands({ ...base, allyDeafened: null })).toBe(false);
    expect(hearsAndUnderstands({ ...base, allyDeafened: undefined })).toBe(false);
  });
  it('excludes a silenced user, treating undefined as not silenced', () => {
    expect(hearsAndUnderstands({ ...base, userSilenced: true })).toBe(false);
    expect(hearsAndUnderstands({ ...base, userSilenced: undefined })).toBe(true);
  });
  it('excludes no shared language and missing or empty lists', () => {
    expect(hearsAndUnderstands({ ...base, allyLanguages: ['elven'] })).toBe(false);
    expect(hearsAndUnderstands({ ...base, allyLanguages: null })).toBe(false);
    expect(hearsAndUnderstands({ ...base, allyLanguages: [] })).toBe(false);
    expect(hearsAndUnderstands({ ...base, userLanguages: null })).toBe(false);
    expect(hearsAndUnderstands({ ...base, userLanguages: [] })).toBe(false);
  });
  it('compares languages case-insensitively', () => {
    expect(hearsAndUnderstands({ ...base, userLanguages: ['JOTUN'], allyLanguages: ['jotun'] })).toBe(true);
  });
  it('telepathic ignores languages, Deafened and silence but still needs range', () => {
    const t = { distanceFeet: 90, rangeFeet: 100, telepathic: true, userSilenced: true, allyDeafened: true, allyLanguages: null, userLanguages: null };
    expect(hearsAndUnderstands(t)).toBe(true);
    expect(hearsAndUnderstands({ ...t, distanceFeet: 101 })).toBe(false);
  });
});

describe('parseTelepathyRangeFeet', () => {
  it('reads the range', () => {
    expect(parseTelepathyRangeFeet('telepathy 100 feet')).toBe(100);
    expect(parseTelepathyRangeFeet('Telepathy 60 ft.')).toBe(60);
  });
  it('is null for no telepathy', () => {
    expect(parseTelepathyRangeFeet('')).toBeNull();
    expect(parseTelepathyRangeFeet(undefined)).toBeNull();
    expect(parseTelepathyRangeFeet('darkvision')).toBeNull();
  });
});

describe('isOgre / isEvil', () => {
  const a = (name, traits) => ({ name, system: { traits: { value: traits } } });
  it('isOgre', () => {
    expect(isOgre(a('Ogre Warrior', ['giant', 'humanoid']))).toBe(true);
    expect(isOgre(a('Thing', ['ogre']))).toBe(true);
    expect(isOgre(a('Ogre Spider', ['animal']))).toBe(false);
    expect(isOgre(a('Hill Giant', ['giant']))).toBe(false);
    expect(isOgre({})).toBe(false);
  });
  it('isEvil', () => {
    expect(isEvil(a('Imp', ['devil', 'evil']))).toBe(true);
    expect(isEvil(a('Cat', ['animal']))).toBe(false);
    expect(isEvil({})).toBe(false);
  });
});
