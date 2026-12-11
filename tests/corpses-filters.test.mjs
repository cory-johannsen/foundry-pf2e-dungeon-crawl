// tests/corpses-filters.test.mjs -- #1685: the corpse filters beyond age and distance.
import { describe, it, expect } from 'vitest';
import { corpsesNear } from '../scripts/corpses.mjs';

const MODULE = 'pf2e-dungeon-crawl';
const tok = (id, x, y, record, extra = {}) => ({ id, x, y, getFlag: (m, k) => (m === MODULE && k === 'corpse' ? record : undefined), ...extra });
const rec = (extra = {}) => ({ diedAtWorldTime: 0, x: 0, y: 0, traits: [], consumedBy: [], ...extra });
const from = { x: 0, y: 0 };
const base = { adjacent: true, maxAgeSeconds: 3600, now: 10 };
const ids = (list) => list.map((c) => c.tokenId);

describe('corpsesNear filters (#1685)', () => {
  it('minSize: a Tiny corpse fails a Small-or-larger filter, Small and larger pass', () => {
    const tokens = [
      tok('tiny', 100, 0, rec({ size: 'tiny' })),
      tok('sm', 100, 0, rec({ size: 'sm' })),
      tok('med', 100, 0, rec({ size: 'med' })),
      tok('grg', 100, 0, rec({ size: 'grg' })),
    ];
    expect(ids(corpsesNear(tokens, from, { ...base, minSize: 'sm' })).sort()).toEqual(['grg', 'med', 'sm']);
    expect(ids(corpsesNear(tokens, from, { ...base, minSize: 'lg' }))).toEqual(['grg']);
  });

  it('a record with no size (or an unknown one) never passes minSize', () => {
    const tokens = [tok('none', 100, 0, rec()), tok('odd', 100, 0, rec({ size: 'colossal' }))];
    expect(corpsesNear(tokens, from, { ...base, minSize: 'sm' })).toEqual([]);
  });

  it('requireTraits is any-of; excludeTraits rejects on any', () => {
    const tokens = [
      tok('evil', 100, 0, rec({ traits: ['evil', 'humanoid'] })),
      tok('chaotic', 100, 0, rec({ traits: ['chaotic'] })),
      tok('plain', 100, 0, rec({ traits: ['humanoid'] })),
    ];
    expect(ids(corpsesNear(tokens, from, { ...base, requireTraits: ['evil', 'chaotic'] })).sort()).toEqual(['chaotic', 'evil']);
    expect(ids(corpsesNear(tokens, from, { ...base, excludeTraits: ['evil'] })).sort()).toEqual(['chaotic', 'plain']);
  });

  it('age: a corpse 61 s old fails a 60 s window', () => {
    const t = [tok('c', 100, 0, rec({ diedAtWorldTime: 0 }))];
    expect(corpsesNear(t, from, { ...base, maxAgeSeconds: 60, now: 60 })).toHaveLength(1);
    expect(corpsesNear(t, from, { ...base, maxAgeSeconds: 60, now: 61 })).toHaveLength(0);
  });

  it('sameSpace: the corpse must overlap the footprint, one square away fails', () => {
    const same = tok('same', 0, 0, rec());
    const away = tok('away', 100, 0, rec());
    expect(ids(corpsesNear([same, away], from, { ...base, sameSpace: true }))).toEqual(['same']);
    expect(ids(corpsesNear([same, away], from, base)).sort()).toEqual(['away', 'same']);
  });

  it('sameSpace holds for a larger user footprint overlapping the corpse', () => {
    const inside = tok('inside', 100, 100, rec());
    const user = { x: 0, y: 0, width: 2, height: 2 };
    expect(ids(corpsesNear([inside], user, { ...base, sameSpace: true }))).toEqual(['inside']);
  });

  it('combined filters all apply', () => {
    const tokens = [
      tok('ok', 0, 0, rec({ size: 'med', traits: ['evil'] })),
      tok('small-fail', 0, 0, rec({ size: 'tiny', traits: ['evil'] })),
      tok('trait-fail', 0, 0, rec({ size: 'med', traits: ['good'] })),
      tok('space-fail', 100, 0, rec({ size: 'med', traits: ['evil'] })),
    ];
    const opts = { ...base, minSize: 'sm', requireTraits: ['evil'], excludeTraits: ['undead'], sameSpace: true };
    expect(ids(corpsesNear(tokens, from, opts))).toEqual(['ok']);
  });

  it('defaults leave existing behaviour unchanged', () => {
    const tokens = [tok('a', 100, 0, rec()), tok('b', 100, 0, rec({ size: 'tiny', traits: ['x'] }))];
    expect(corpsesNear(tokens, from, base)).toHaveLength(2);
    expect(corpsesNear(tokens, from, { ...base, minSize: null, requireTraits: null, excludeTraits: null, sameSpace: false })).toHaveLength(2);
  });
});

describe('orNames (#1685, Ore Louse)', () => {
  it('a corpse passes on a required trait OR a name substring, and neither fails', () => {
    const tokens = [
      tok('metal', 100, 0, rec({ name: 'Iron Golem', traits: ['metal'] })),
      tok('louse', 100, 0, rec({ name: 'Ore Louse', traits: ['beast'] })),
      tok('plain', 100, 0, rec({ name: 'Goblin', traits: ['humanoid'] })),
    ];
    const opts = { ...base, requireTraits: ['metal'], orNames: ['ore louse'] };
    expect(ids(corpsesNear(tokens, from, opts)).sort()).toEqual(['louse', 'metal']);
    expect(ids(corpsesNear(tokens, from, { ...base, orNames: ['ore louse'] }))).toEqual(['louse']);
  });
});

describe('corpsesNear husks (#1674)', () => {
  it('a husked corpse is never returned, a normal one still is', () => {
    const tokens = [tok('husk', 100, 0, rec({ husk: true })), tok('fresh', 100, 0, rec())];
    expect(ids(corpsesNear(tokens, from, base))).toEqual(['fresh']);
    expect(ids(corpsesNear(tokens, from, { ...base, allowNonFlesh: true }))).toEqual(['fresh']);
  });
});
