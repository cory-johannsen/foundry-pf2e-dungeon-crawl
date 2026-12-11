import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { validateRageTable, rageEntryFor } from '../scripts/npc-rage.mjs';
import { crossCheckRage, addToFormula } from './helpers/rage-crosscheck.mjs';

// #1668: each entry's hand-entered numbers against the item's own rule elements, where both carry the value.
const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const { entries } = validateRageTable(read('../data/npc-rage-abilities.json'));
const slice = read('./fixtures/npc-rage-slice.json').entries;

describe('entries against the item rules', () => {
  it('every entry agrees with its item where both carry a value', () => {
    for (const row of slice) {
      const entry = rageEntryFor(row.item, entries);
      expect(entry, `${row.actor}: ${row.name}`).not.toBeNull();
      expect(crossCheckRage(entry, row), `${row.actor}: ${row.name}`).toEqual([]);
    }
  });
  it('the cross-check compares something for most entries (not vacuous)', () => {
    let compared = 0;
    for (const row of slice) compared += crossCheckRage(rageEntryFor(row.item, entries), row, { count: true }).compared;
    expect(compared).toBeGreaterThanOrEqual(45);
  });
});

describe('the text\'s absolute AC and Strike damage follow from the base creature and the deltas', () => {
  it.each([['Villamor Koth', 33], ['Giant Badger', 17], ['Rage Rider', 27]])('%s: base AC plus the delta is %i', (actor, ac) => {
    const row = slice.find((r) => r.actor === actor);
    const entry = rageEntryFor(row.item, entries);
    expect(entry.ac.absolute).toBe(ac);
    expect(row.baseAc + entry.ac.delta).toBe(ac);
  });
  it('the Badger and Rage Rider Strikes: base damage plus the bonus is the text formula', () => {
    for (const actor of ['Giant Badger', 'Rage Rider']) {
      const row = slice.find((r) => r.actor === actor);
      const entry = rageEntryFor(row.item, entries);
      for (const s of entry.absoluteStrikes) {
        const bonus = entry.damage.find((d) => d.weaponMatch === s.weaponMatch).bonus;
        const strike = row.melee.find((m) => m.name.toLowerCase() === s.weaponMatch);
        expect(addToFormula(strike.damage[0], bonus), `${actor} ${s.weaponMatch}`).toBe(s.formula);
      }
    }
  });
});

describe('a mismatch is reported with the entry, the field and both values', () => {
  const row = slice.find((r) => r.actor === 'Kharostan');
  const entry = rageEntryFor(row.item, entries);
  it('temp HP', () => {
    const bad = crossCheckRage({ ...entry, tempHp: 31 }, row);
    expect(bad).toEqual([{ entry: entry.key, field: 'tempHp', entryValue: 31, itemValue: 30 }]);
  });
  it('AC delta, damage bonus and Speed bonus', () => {
    expect(crossCheckRage({ ...entry, ac: { delta: -2 } }, row)).toEqual([{ entry: entry.key, field: 'ac', entryValue: -2, itemValue: -1 }]);
    expect(crossCheckRage({ ...entry, damage: [{ applies: 'melee', bonus: 10 }] }, row)).toEqual([{ entry: entry.key, field: 'damage', entryValue: [10], itemValue: [12] }]);
    const recon = slice.find((r) => r.actor === 'Recon Scout');
    const reconEntry = rageEntryFor(recon.item, entries);
    expect(crossCheckRage({ ...reconEntry, speedBonusFeet: 15 }, recon)).toEqual([{ entry: reconEntry.key, field: 'speedBonusFeet', entryValue: 15, itemValue: 10 }]);
  });
  it('weakness and persistent dice', () => {
    const grace = slice.find((r) => r.actor.startsWith('Grace'));
    const graceEntry = rageEntryFor(grace.item, entries);
    expect(crossCheckRage({ ...graceEntry, weakness: [{ type: 'unholy', value: 5 }] }, grace)).toEqual([{ entry: graceEntry.key, field: 'weakness', entryValue: [['unholy', 5]], itemValue: [['unholy', 10]] }]);
    const rider = slice.find((r) => r.actor === 'Rage Rider');
    const riderEntry = rageEntryFor(rider.item, entries);
    const damage = [{ ...riderEntry.damage[0], persistent: { formula: '1d6', type: 'bleed' } }];
    expect(crossCheckRage({ ...riderEntry, damage }, rider)).toEqual([{ entry: riderEntry.key, field: 'persistent', entryValue: ['1d6 bleed'], itemValue: ['2d6 bleed'] }]);
  });
  it('compares nothing when the item carries no rules for the field', () => {
    const tempest = slice.find((r) => r.name === 'Tempest Rage');
    expect(crossCheckRage(rageEntryFor(tempest.item, entries), tempest, { count: true })).toEqual({ problems: [], compared: 0 });
  });
});
