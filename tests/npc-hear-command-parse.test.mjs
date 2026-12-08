// tests/npc-hear-command-parse.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { parseSelfAbility, describeNpcSelfAbility } from '../scripts/npc-self-parse.mjs';
import { recognizeHearCommand } from '../scripts/npc-hear-command-parse.mjs';

const fx = JSON.parse(readFileSync(new URL('./fixtures/npc-hear-command-items.json', import.meta.url), 'utf8'));
const edited = (key, from, to) => {
  const item = structuredClone(fx[key].item);
  item.system.description.value = item.system.description.value.replace(from, to);
  expect(item.system.description.value).not.toBe(fx[key].item.system.description.value);
  return item;
};

describe('hear-command recognizer (#1772)', () => {
  it('parses Bellowing Command', () => {
    expect(parseSelfAbility(fx.bellowing.item)).toEqual({
      family: 'hearCommandQuickened',
      cost: 1,
      frequency: null,
      requirements: [],
      rechargeFormula: null,
      crossRecharge: null,
      glowRider: false,
      corpse: null,
      conditions: [],
      params: { rangeFeet: 60, traitFilter: 'ogre', restrictTo: ['step', 'stride'] },
    });
  });
  it('parses Tactician of Cocytus', () => {
    expect(parseSelfAbility(fx.tactician.item)).toEqual({
      family: 'telepathicStride',
      cost: 1,
      frequency: null,
      requirements: [],
      rechargeFormula: null,
      crossRecharge: null,
      glowRider: false,
      corpse: null,
      conditions: [],
      params: { telepathic: true, traitFilter: 'evil' },
    });
  });
  it('rejects a one-word change in either description', () => {
    expect(parseSelfAbility(edited('bellowing', 'Each ogre ally', 'Each giant ally'))).toBeNull();
    expect(recognizeHearCommand(edited('bellowing', 'Step or Stride', 'Step or Strike'), { renderPlain: (h) => h })).toBeNull();
    expect(parseSelfAbility(edited('tactician', 'all commanded or allied evil', 'all commanded or allied'))).toBeNull();
    expect(parseSelfAbility(edited('tactician', 'immediately Stride', 'immediately Step'))).toBeNull();
  });
  it('returns null for an unrelated item and for Bark Orders', () => {
    expect(recognizeHearCommand({ name: 'Claw', system: { description: { value: '<p>x</p>' } } }, { renderPlain: (h) => h })).toBeNull();
    const row = readFileSync(new URL('./fixtures/npc-ally-buff-audit.json', import.meta.url), 'utf8')
      .split('\n')
      .filter((l) => l.includes('"creature":"Kholo Sergeant"') && l.includes('Bark Orders'))
      .map((l) => JSON.parse(l.trim().replace(/,$/, '')))[0];
    expect(row.item.system.description.value).toContain('hear and understand this order');
    expect(parseSelfAbility(row.item)).toBeNull();
  });
  it('describes both with the ally names', () => {
    const b = parseSelfAbility(fx.bellowing.item);
    const t = parseSelfAbility(fx.tactician.item);
    expect(describeNpcSelfAbility(b, { allyNames: ['Ogre A', 'Ogre B'] })).toBe('commands 2 ogre allies to hasten (Quickened, Step or Stride only): Ogre A, Ogre B');
    expect(describeNpcSelfAbility(t, { allyNames: ['Imp'] })).toBe('telepathically repositions 1 ally (free Stride): Imp');
  });
});
