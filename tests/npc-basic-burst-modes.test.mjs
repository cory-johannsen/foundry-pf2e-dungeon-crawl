import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import { describe, it, expect } from 'vitest';
import { validateBasicBurstTable, entryForMode, modeCountOf, actionChoicesOf, saveModifierFor, burstFeetFor } from '../scripts/npc-basic-burst.mjs';

// #3650: alternative areas (`modes`), a conditional save modifier and damage by actions.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const RAW = load('data/npc-basic-burst-saves.json');
const SCHEMA = load('data/schema/npc-basic-burst-saves.schema.json');
const { entries: TABLE } = validateBasicBurstTable(RAW);
const PLAIN = RAW.entries[0];
const dmg = (formula, type = 'piercing') => [{ formula, type }];
const base = () => ({ name: 'X', descriptionHash: '0123456789abcd', save: { type: 'reflex', dc: 29 } });
const modesRow = (modes) => ({ ...base(), modes });
const BURST15 = { shape: 'burst', rangeFeet: 200, size: [{ feet: 15 }, { feet: 10, whenSegmentsAtMost: 2 }], damage: dmg('4d8') };
const BURST10 = { shape: 'burst', rangeFeet: 100, size: [{ feet: 10 }, { feet: 5, whenSegmentsAtMost: 2 }], damage: dmg('6d8') };
const CONE = { shape: 'cone', size: [{ feet: 15 }], damage: dmg('9d8', 'bludgeoning') };
const check = (row) => validateBasicBurstTable({ entries: [row] });

describe('modes (#3650)', () => {
  it('accepts two burst modes and a cone plus burst', () => {
    expect(check(modesRow([BURST15, BURST10])).problems).toEqual([]);
    expect(check(modesRow([CONE, { shape: 'burst', rangeFeet: 100, size: [{ feet: 5 }], damage: dmg('9d8', 'bludgeoning') }])).problems).toEqual([]);
  });
  it.each([
    ['one mode', (r) => { r.modes = [BURST15]; }, /two to four/],
    ['five modes', (r) => { r.modes = Array(5).fill(BURST15); }, /two to four/],
    ['top-level burst beside modes', (r) => { r.burst = [{ feet: 5 }]; }, /give one form/],
    ['top-level damage beside modes', (r) => { r.damage = dmg('1d6'); }, /give one form/],
    ['top-level rangeFeet beside modes', (r) => { r.rangeFeet = 30; }, /give one form/],
    ['a burst without rangeFeet', (r) => { r.modes = [{ ...BURST15, rangeFeet: undefined }, BURST10]; }, /a burst needs rangeFeet/],
    ['a cone with rangeFeet', (r) => { r.modes = [{ ...CONE, rangeFeet: 30 }, BURST10]; }, /no rangeFeet/],
    ['an unknown shape', (r) => { r.modes = [{ ...CONE, shape: 'line' }, BURST10]; }, /shape must be one of/],
    ['a mode with two unconditional sizes', (r) => { r.modes = [{ ...BURST15, size: [{ feet: 15 }, { feet: 10 }] }, BURST10]; }, /exactly one unconditional/],
    ['a mode with no damage', (r) => { r.modes = [{ ...BURST15, damage: [] }, BURST10]; }, /damage must be a non-empty list/],
    ['an unknown mode key', (r) => { r.modes = [{ ...BURST15, spice: 1 }, BURST10]; }, /unknown field/],
  ])('rejects %s', (_n, mutate, re) => {
    const r = modesRow([BURST15, BURST10]);
    mutate(r);
    const out = check(r);
    expect(out.entries).toEqual([]);
    expect(out.problems.join('\n')).toMatch(re);
  });
  it('a mode size may use the squares threshold (normalised to segments)', () => {
    const out = check(modesRow([{ ...BURST15, size: [{ feet: 15 }, { feet: 10, whenSquaresAtMost: 8 }] }, BURST10]));
    expect(out.problems).toEqual([]);
    expect(out.entries[0].modes[0].size).toEqual([{ feet: 15 }, { feet: 10, whenSegmentsAtMost: 2 }]);
  });
  it('entryForMode flattens a mode into the plain row shape; a stale index is null; a plain row is itself with shape burst', () => {
    const row = check(modesRow([BURST15, BURST10])).entries[0];
    expect(modeCountOf(row)).toBe(2);
    const m1 = entryForMode(row, 1);
    expect(m1).toMatchObject({ shape: 'burst', rangeFeet: 100, damage: dmg('6d8'), save: { dc: 29 } });
    expect(m1.modes).toBeUndefined();
    expect([4, NaN, 2].map((s) => burstFeetFor(m1, s))).toEqual([10, 10, 5]);
    expect(entryForMode(row, 2)).toBeNull();
    const plain = TABLE[0];
    expect(modeCountOf(plain)).toBe(1);
    expect(entryForMode(plain, 0)).toMatchObject({ shape: 'burst', rangeFeet: plain.rangeFeet, damage: plain.damage });
    expect(entryForMode(plain, 1)).toBeNull();
    expect(entryForMode(null, 0)).toBeNull();
  });
  it('every shipped row that is not a modes row is unchanged by the flattening', () => {
    for (const r of TABLE.filter((x) => !x.modes)) {
      const f = entryForMode(r, 0);
      expect({ ...f, shape: undefined }).toEqual({ ...r, shape: undefined });
    }
  });
});

describe('damageByActions (#3650)', () => {
  const byActions = () => ({ ...base(), rangeFeet: 150, burst: [{ feet: 10 }, { feet: 5, whenSegmentsAtMost: 2 }], damageByActions: [{ actions: 1, damage: dmg('1d6+3') }, { actions: 2, damage: dmg('3d6+6') }, { actions: 3, damage: dmg('4d6+6') }] });
  it('accepts one list per action count and flattens by the count', () => {
    const row = check(byActions()).entries[0];
    expect(actionChoicesOf(row)).toEqual([1, 2, 3]);
    expect(entryForMode(row, 0, 2).damage).toEqual(dmg('3d6+6'));
    expect(entryForMode(row, 0, 3).damage).toEqual(dmg('4d6+6'));
    expect(entryForMode(row, 0, null)).toBeNull();
    expect(entryForMode(row, 0, 5)).toBeNull();
    expect(actionChoicesOf(TABLE[0])).toEqual([null]);
  });
  it.each([
    ['a duplicate actions', (r) => { r.damageByActions[1].actions = 1; }, /duplicate actions/],
    ['actions 4', (r) => { r.damageByActions[1].actions = 4; }, /actions must be 1, 2 or 3/],
    ['a top-level damage beside it', (r) => { r.damage = dmg('1d6'); }, /replaces damage/],
    ['an empty list', (r) => { r.damageByActions = []; }, /non-empty/],
    ['a list with no damage', (r) => { r.damageByActions[0].damage = []; }, /non-empty/],
    ['modes beside it', (r) => { r.modes = [BURST15, BURST10]; }, /give one form/],
  ])('rejects %s', (_n, mutate, re) => {
    const r = byActions();
    mutate(r);
    expect(check(r).problems.join('\n')).toMatch(re);
  });
});

describe('saveModifier (#3650)', () => {
  const withMod = (m) => ({ ...PLAIN, saveModifier: m });
  const GOOD = { value: -1, type: 'circumstance', when: 'targetInBrightLight' };
  it('accepts the bright-light modifier and gives it only for bright light', () => {
    const row = check(withMod(GOOD)).entries[0];
    expect(check(withMod(GOOD)).problems).toEqual([]);
    expect(saveModifierFor(row, { brightLight: true })).toEqual({ value: -1, type: 'circumstance' });
    for (const b of [false, undefined, null, 'yes']) expect(saveModifierFor(row, { brightLight: b })).toBeNull();
    expect(saveModifierFor(TABLE[0], { brightLight: true })).toBeNull();
  });
  it.each([
    ['value 0', { ...GOOD, value: 0 }, /non-zero integer/],
    ['a decimal value', { ...GOOD, value: -1.5 }, /non-zero integer/],
    ['an unknown type', { ...GOOD, type: 'mood' }, /type must be/],
    ['another when', { ...GOOD, when: 'always' }, /when must be/],
    ['an unknown key', { ...GOOD, x: 1 }, /unknown field/],
  ])('rejects %s', (_n, m, re) => {
    expect(check(withMod(m)).problems.join('\n')).toMatch(re);
  });
});

describe('the schema agrees (#3650)', () => {
  const validate = new Ajv({ allErrors: true, strict: false }).compile(SCHEMA);
  const rawWith = (e) => ({ ...RAW, entries: [e] });
  it('accepts the three new forms and rejects a row with neither area form', () => {
    expect(validate(RAW), JSON.stringify(validate.errors)).toBe(true);
    expect(validate(rawWith(modesRow([BURST15, BURST10]))), JSON.stringify(validate.errors)).toBe(true);
    expect(validate(rawWith({ ...PLAIN, saveModifier: { value: -1, type: 'circumstance', when: 'targetInBrightLight' } }))).toBe(true);
    const { rangeFeet, burst, damage, ...none } = PLAIN;
    expect(validate(rawWith(none))).toBe(false);
    expect(validate(rawWith({ ...PLAIN, saveModifier: { value: 0, type: 'circumstance', when: 'targetInBrightLight' } }))).toBe(false);
    expect(validate(rawWith(modesRow([BURST15])))).toBe(false);
  });
});
