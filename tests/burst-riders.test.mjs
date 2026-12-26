import { describe, it, expect } from 'vitest';
import { riderProblems, ridersFor, splitRiders, selfHpLossFor } from '../scripts/burst-riders.mjs';
import { validateBasicBurstTable } from '../scripts/npc-basic-burst.mjs';
import { readFileSync } from 'node:fs';

// #3649: the pure side of the failure riders: validation, the per-degree selection and the split into the degree applier's shape.
const TABLE = validateBasicBurstTable(JSON.parse(readFileSync(new URL('../data/npc-basic-burst-saves.json', import.meta.url), 'utf8'))).entries;
const clumsy = (value) => ({ condition: { slug: 'clumsy', value, untilSourceTurn: true } });
const IMPALING = { riders: { fail: [clumsy(1)], criticalFailure: [clumsy(2)] } };
const STOP = { riders: { fail: [{ penalty: { type: 'circumstance', value: -10, selectors: ['all-speeds'], rounds: 1 } }], criticalFailure: [{ condition: { slug: 'immobilized', escapeDc: 25 } }] } }; // #3828: the text's own `[[/act escape dc=25]]`

describe('riderProblems (#3649)', () => {
  it('accepts each of the four rider kinds', () => {
    expect(riderProblems({
      fail: [clumsy(1), { condition: { slug: 'dazzled', rounds: 1 } }, { penalty: { type: 'status', value: -2, selectors: ['all'], minutes: 1 } }, { persistent: { formula: '2d6', type: 'fire' } }],
      criticalFailure: [{ condition: { slug: 'prone' } }, { condition: { slug: 'deafened', minutes: 1 } }, { selfHpLoss: { formula: '1d4' } }],
    })).toEqual([]);
  });
  it.each([
    ['not an object', [], /must be an object/],
    ['empty', {}, /must not be empty/],
    ['an unknown list', { success: [clumsy(1)] }, /not a list/],
    ['an empty list', { fail: [] }, /non-empty array/],
    ['a rider with two kinds', { fail: [{ condition: { slug: 'prone' }, persistent: { formula: '1d6', type: 'fire' } }] }, /exactly one of/],
    ['a rider of an unknown kind', { fail: [{ smite: {} }] }, /exactly one of/],
    ['an unknown condition', { fail: [{ condition: { slug: 'bogus' } }] }, /known condition/],
    ['a zero value', { fail: [{ condition: { slug: 'clumsy', value: 0 } }] }, /positive integer/],
    ['rounds and minutes', { fail: [{ condition: { slug: 'dazzled', rounds: 1, minutes: 1 } }] }, /rounds or minutes, not both/],
    ['untilSourceTurn with rounds', { fail: [{ condition: { slug: 'clumsy', value: 1, rounds: 1, untilSourceTurn: true } }] }, /not both/],
    ['untilSourceTurn: false', { fail: [{ condition: { slug: 'clumsy', value: 1, untilSourceTurn: false } }] }, /must be true/],
    ['an unknown penalty selector', { fail: [{ penalty: { type: 'status', value: -2, selectors: ['mood'], rounds: 1 } }] }, /selectors/],
    ['a penalty with no duration', { fail: [{ penalty: { type: 'status', value: -2, selectors: ['all'] } }] }, /rounds or minutes required/],
    ['a persistent type off the list', { fail: [{ persistent: { formula: '1d6', type: 'mood' } }] }, /persistent must be/],
    ['a bad selfHpLoss', { fail: [{ selfHpLoss: { formula: 'lots' } }] }, /selfHpLoss must be/],
  ])('rejects %s', (_n, riders, re) => {
    expect(riderProblems(riders).join('\n')).toMatch(re);
  });
});

describe('the escapeDc of a holding condition (#3828)', () => {
  const held = (extra) => ({ criticalFailure: [{ condition: { slug: 'immobilized', ...extra } }] });
  it('accepts a positive whole number on grabbed, immobilized and restrained', () => {
    for (const slug of ['grabbed', 'immobilized', 'restrained']) expect(riderProblems({ criticalFailure: [{ condition: { slug, escapeDc: 25 } }] })).toEqual([]);
  });
  it.each([
    ['zero', held({ escapeDc: 0 })],
    ['a fraction', held({ escapeDc: 24.5 })],
    ['a string', held({ escapeDc: '25' })],
    ['a negative', held({ escapeDc: -1 })],
  ])('rejects %s', (_n, riders) => expect(riderProblems(riders).join('\n')).toMatch(/escapeDc must be a positive integer/));
  it('rejects it on a condition that holds nothing (prone, clumsy)', () => {
    expect(riderProblems({ fail: [{ condition: { slug: 'prone', escapeDc: 20 } }] }).join('\n')).toMatch(/escapeDc only applies to grabbed, immobilized or restrained/);
  });
  it('splitRiders keeps the degree condition exactly as before and lists the escape separately', () => {
    const s = splitRiders(ridersFor(STOP, 'criticalFailure'));
    expect(s.degree.conditions).toEqual([{ slug: 'immobilized' }]);
    expect(s.escapes).toEqual([{ slug: 'immobilized', dc: 25 }]);
    expect(splitRiders([clumsy(1)]).escapes).toEqual([]);
  });
});

describe('ridersFor (#3649)', () => {
  it('a failure gets the fail list only; a critical failure gets fail merged with criticalFailure, the later same condition replacing the earlier', () => {
    expect(ridersFor(IMPALING, 'failure')).toEqual([clumsy(1)]);
    expect(ridersFor(IMPALING, 'criticalFailure')).toEqual([clumsy(2)]);
    expect(ridersFor(STOP, 'failure')).toEqual(STOP.riders.fail);
    expect(ridersFor(STOP, 'criticalFailure')).toEqual([...STOP.riders.fail, ...STOP.riders.criticalFailure]);
  });
  it('a success, a critical success, no riders and no row get none; the result is a copy', () => {
    for (const o of ['success', 'criticalSuccess']) expect(ridersFor(IMPALING, o)).toEqual([]);
    expect(ridersFor({}, 'failure')).toEqual([]);
    expect(ridersFor(null, 'criticalFailure')).toEqual([]);
    ridersFor(IMPALING, 'failure')[0].condition.value = 9;
    expect(IMPALING.riders.fail[0].condition.value).toBe(1);
  });
  it('a penalty of the same type and selectors is replaced too', () => {
    const row = { riders: { fail: [{ penalty: { type: 'circumstance', value: -10, selectors: ['all-speeds'], rounds: 1 } }], criticalFailure: [{ penalty: { type: 'circumstance', value: -20, selectors: ['all-speeds'], rounds: 1 } }] } };
    expect(ridersFor(row, 'criticalFailure').map((r) => r.penalty.value)).toEqual([-20]);
  });
});

describe('splitRiders (#3649)', () => {
  it("Stop Where You Are's critical failure: the Speeds penalty for 1 round (6 s) and Immobilized with no duration", () => {
    const s = splitRiders(ridersFor(STOP, 'criticalFailure'));
    expect(s.degree.penalties).toEqual([{ type: 'circumstance', value: -10, selectors: ['all-speeds'], durationSeconds: 6 }]);
    expect(s.degree.conditions).toEqual([{ slug: 'immobilized' }]);
    expect(s.degree.conditions[0]).not.toHaveProperty('durationSeconds');
  });
  it('untilSourceTurn is the applier\'s actorNextTurnStart; minutes are 60 s; persistent and selfHpLoss are split out', () => {
    const s = splitRiders([clumsy(2), { condition: { slug: 'deafened', minutes: 1 } }, { persistent: { formula: '4d6', type: 'fire' } }, { selfHpLoss: { formula: '1d4' } }]);
    expect(s.degree.conditions).toEqual([{ slug: 'clumsy', value: 2, durationSeconds: 'actorNextTurnStart' }, { slug: 'deafened', durationSeconds: 60 }]);
    expect(s.persistent).toEqual([{ formula: '4d6', type: 'fire' }]);
    expect(s.selfHpLoss).toBe('1d4');
  });
  it('no riders gives an empty degree', () => {
    expect(splitRiders([])).toMatchObject({ degree: { conditions: [], penalties: [] }, persistent: [], selfHpLoss: null });
  });
});

describe('an always list (#3797): the user\'s HP loss whatever the saves', () => {
  const row = { riders: { always: [{ selfHpLoss: { formula: '1d4' } }], criticalFailure: [{ condition: { slug: 'clumsy', value: 1, rounds: 1 } }] } };
  it('validates with only selfHpLoss in it; any other rider kind or an empty list is refused', () => {
    expect(riderProblems(row.riders)).toEqual([]);
    expect(riderProblems({ always: [{ condition: { slug: 'clumsy', value: 1, rounds: 1 } }] }).join()).toMatch(/always/);
    expect(riderProblems({ always: [] }).join()).toMatch(/non-empty/);
  });
  it('selfHpLossFor returns it for every set of outcomes, including all successes and no victims', () => {
    for (const outcomes of [['success', 'criticalSuccess'], [], ['failure'], ['criticalFailure']]) expect(selfHpLossFor(row, outcomes)).toBe('1d4');
  });
  it('a creature never takes an always rider (ridersFor ignores the list)', () => {
    for (const o of ['criticalSuccess', 'success', 'failure', 'criticalFailure']) expect(JSON.stringify(ridersFor(row, o))).not.toMatch(/selfHpLoss/);
  });
});

describe('selfHpLossFor (#3649)', () => {
  const row = { riders: { criticalFailure: [{ selfHpLoss: { formula: '1d4' } }] } };
  it('is the formula when some victim rolled a degree that carries it, once; null otherwise', () => {
    expect(selfHpLossFor(row, ['success', 'criticalFailure', 'criticalFailure'])).toBe('1d4');
    expect(selfHpLossFor(row, ['failure', 'success'])).toBeNull();
    expect(selfHpLossFor(row, [])).toBeNull();
  });
});

describe('the shipped rows (#3649)', () => {
  const byName = (n) => TABLE.filter((r) => r.name === n);
  it('Impaling Barrage: Clumsy 1 until the legion\'s next turn, Clumsy 2 on a critical failure', () => {
    const [r] = byName('Impaling Barrage');
    expect(r.riders).toEqual(IMPALING.riders);
  });
  it('Admonishing Hymn: Deafened for 1 minute on a critical failure only', () => {
    const [r] = byName('Admonishing Hymn');
    expect(r.riders).toEqual({ criticalFailure: [{ condition: { slug: 'deafened', minutes: 1 } }] });
  });
  it('Exploding Red Breath: four rows, persistent fire on a failure, a 1d4 recharge', () => {
    const rows = byName('Exploding Red Breath');
    expect(rows).toHaveLength(4);
    expect(rows.map((r) => r.riders.fail[0].persistent.formula).sort()).toEqual(['1d6', '2d6', '3d6', '4d6']);
    for (const r of rows) expect(r.recharge).toEqual({ dice: '1d4' });
  });
  it('Stop Where You Are and Tremor', () => {
    expect(byName('Stop Where You Are')[0].riders).toEqual(STOP.riders);
    const [t] = byName('Tremor');
    expect(t.riders).toEqual({ criticalFailure: [{ condition: { slug: 'prone' } }] });
    expect(t.gmNote).toBe('tremorTerrain');
  });
  it('Pistol Salvo has no row (the three frequency texts have one since #3797)', () => {
    for (const n of ['Pistol Salvo']) expect(byName(n)).toEqual([]);
    for (const n of ['Firecracker Salvo', 'Grem-a-pult', 'Storm of Paper']) expect(byName(n)).toHaveLength(1);
  });
});

// #3718: the `hold` rider: Immobilized until the creature Escapes or the row's zone ends.
describe('the hold rider (#3718)', () => {
  const hold = (over = {}) => ({ hold: { condition: 'immobilized', escapeDC: 20, subject: 'the roots', ...over } });
  it('is valid on fail and on criticalFailure', () => {
    expect(riderProblems({ fail: [hold()] })).toEqual([]);
    expect(riderProblems({ fail: [hold()], criticalFailure: [hold()] })).toEqual([]);
  });
  it.each([
    ['a condition other than immobilized', hold({ condition: 'prone' }), /hold\.condition must be "immobilized"/],
    ['no escape DC', hold({ escapeDC: undefined }), /escapeDC must be a positive integer/],
    ['a zero escape DC', hold({ escapeDC: 0 }), /escapeDC must be a positive integer/],
    ['a fractional escape DC', hold({ escapeDC: 20.5 }), /escapeDC must be a positive integer/],
    ['no subject', hold({ subject: undefined }), /subject must be a non-empty string/],
    ['a blank subject', hold({ subject: ' ' }), /subject must be a non-empty string/],
    ['an unknown key', hold({ rounds: 1 }), /unknown field "rounds"/],
  ])('rejects %s', (_n, rider, re) => {
    expect(riderProblems({ fail: [rider] }).join('\n')).toMatch(re);
  });
  it('is one kind per rider: a hold beside a condition in one rider object is rejected', () => {
    expect(riderProblems({ fail: [{ ...hold(), condition: { slug: 'prone' } }] }).join('\n')).toMatch(/exactly one of/);
  });
  it('a critical failure hold replaces the failure hold (one hold, never two)', () => {
    const row = { riders: { fail: [hold({ escapeDC: 20 })], criticalFailure: [hold({ escapeDC: 25 })] } };
    expect(ridersFor(row, 'failure')).toEqual([hold({ escapeDC: 20 })]);
    expect(ridersFor(row, 'criticalFailure')).toEqual([hold({ escapeDC: 25 })]);
    expect(ridersFor({ riders: { fail: [hold()] } }, 'criticalFailure')).toEqual([hold()]); // fail covers a critical failure too
    expect(ridersFor({ riders: { fail: [hold()] } }, 'success')).toEqual([]);
  });
  it('splits into the degree applier\'s Immobilized (no duration) and the hold to record', () => {
    const s = splitRiders([hold()]);
    expect(s.degree.conditions).toEqual([{ slug: 'immobilized' }]);
    expect(s.degree.conditions[0]).not.toHaveProperty('durationSeconds');
    expect(s.holds).toEqual([{ condition: 'immobilized', escapeDC: 20, subject: 'the roots' }]);
  });
  it('a split with no hold carries no holds key (the earlier shapes are unchanged)', () => {
    expect(splitRiders([clumsy(1)])).not.toHaveProperty('holds');
  });
  it('a hold rider on a row with no zone is a table problem; with a zone the row loads', () => {
    const base = { name: 'Take Root', descriptionHash: '17d0d1d8c1762f', rangeFeet: 60, burst: [{ feet: 5 }], save: { type: 'reflex', dc: 20 }, damage: [{ formula: '4d4', type: 'bludgeoning' }], riders: { fail: [hold()] } };
    const without = validateBasicBurstTable({ version: 1, entries: [base] });
    expect(without.entries).toEqual([]);
    expect(without.problems.join('\n')).toMatch(/hold rider needs a zone/);
    const withZone = validateBasicBurstTable({ version: 1, entries: [{ ...base, zone: { difficult: true, durationSeconds: 60 } }] });
    expect(withZone.problems).toEqual([]);
    expect(withZone.entries).toHaveLength(1);
  });
});
