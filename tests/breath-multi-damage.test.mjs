import { describe, it, expect } from 'vitest';
import { breathDamageRollFormula } from '../scripts/breath-multi-damage.mjs';

// #2096: comma-joined typed instances (a `+` join collapses to one untyped instance, checked on the live world).
describe('breathDamageRollFormula', () => {
  it('joins two or more terms with commas, one typed instance per term', () => {
    expect(breathDamageRollFormula([{ formula: '10d6', type: 'fire' }, { formula: '5d12', type: 'bludgeoning' }], '10d6', 'fire')).toBe('(10d6)[fire],(5d12)[bludgeoning]');
    expect(breathDamageRollFormula([{ formula: '1d6', type: 'fire' }, { formula: '1d6', type: 'cold' }, { formula: '1d6', type: 'acid' }], '1d6', 'fire')).toBe('(1d6)[fire],(1d6)[cold],(1d6)[acid]');
  });
  it('is the single (F)[type] for one term, an empty list, or no list', () => {
    expect(breathDamageRollFormula([{ formula: '4d6', type: 'fire' }], '4d6', 'fire')).toBe('(4d6)[fire]');
    expect(breathDamageRollFormula([], '4d6', 'fire')).toBe('(4d6)[fire]');
    expect(breathDamageRollFormula(null, '4d6', 'fire')).toBe('(4d6)[fire]');
    expect(breathDamageRollFormula(undefined, '4d6', 'fire')).toBe('(4d6)[fire]');
  });
});
