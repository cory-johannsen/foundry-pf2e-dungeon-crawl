import { describe, it, expect } from 'vitest';
import { collectDescriptionHashes, loadPf2eDescriptionHashes } from '../tools/lib/pf2e-description-hashes.mjs';
import { descriptionHash } from '../scripts/npc-prose-table.mjs';

// #2197: the helper behind the generic hash-pin test. Shapes are the real pack JSON shapes
// (item doc: system.description.value; actor: items[] of the same).
const H = (html) => descriptionHash(html);
const itemDoc = { name: 'Goblin War Chanter', type: 'action', system: { description: { value: '<p>You sing a <em>goblin</em> song.</p>' } } };
const actor = {
  name: 'Goblin Warrior',
  type: 'npc',
  system: { details: { publicNotes: '<p>not an item description</p>' } },
  items: [
    { name: 'Goblin Scuttle', type: 'action', system: { description: { value: '<p>Scuttle away.</p>' } } },
    { name: 'Goblin Song', type: 'action', system: { description: { value: '<p>Sing.</p>' } } },
  ],
};

describe('collectDescriptionHashes', () => {
  it('keys a top-level item document and every embedded actor item by name', () => {
    const { byName, all } = collectDescriptionHashes([itemDoc, actor]);
    expect([...byName.get('Goblin War Chanter')]).toEqual([H(itemDoc.system.description.value)]);
    expect([...byName.get('Goblin Scuttle')]).toEqual([H('<p>Scuttle away.</p>')]);
    expect([...byName.get('Goblin Song')]).toEqual([H('<p>Sing.</p>')]);
    expect(all.has(H('<p>Sing.</p>'))).toBe(true);
    expect(all.size).toBe(3);
  });
  it('does not crash on items without system.description or with a null description, and adds nothing for them', () => {
    const docs = [
      { name: 'Bare', items: [{ name: 'NoSystem' }, { name: 'NoDesc', system: {} }, { name: 'NullDesc', system: { description: null } }, null] },
      { name: 'NullValue', system: { description: { value: null } } },
      null,
    ];
    expect(() => collectDescriptionHashes(docs)).not.toThrow();
    const { byName, all } = collectDescriptionHashes(docs);
    expect(byName.size).toBe(0);
    expect(all.size).toBe(0);
  });
  it('hashes a hazard\'s routine text under the hazard\'s name (#3251: the hazard routine table pins it)', () => {
    const hazard = { name: 'Gravehall Trap', type: 'hazard', system: { description: { value: '<p>Desc.</p>' }, details: { isComplex: true, routine: '<p>(1 action) Fists.</p>' } } };
    const { byName, all } = collectDescriptionHashes([hazard]);
    expect([...byName.get('Gravehall Trap')].sort()).toEqual([H('<p>Desc.</p>'), H('<p>(1 action) Fists.</p>')].sort());
    expect(all.has(H('<p>(1 action) Fists.</p>'))).toBe(true);
    expect(collectDescriptionHashes([{ name: 'Empty', system: { details: { routine: '' } } }]).all.size).toBe(0); // an empty routine (Summoning Rune) adds nothing
  });
  it('gathers two texts of one name into a two-element set', () => {
    const { byName } = collectDescriptionHashes([
      { name: 'Rage', system: { description: { value: '<p>Version one.</p>' } } },
      { name: 'Actor', items: [{ name: 'Rage', system: { description: { value: '<p>Version two.</p>' } } }] },
    ]);
    expect(byName.get('Rage').size).toBe(2);
  });
});

describe('loadPf2eDescriptionHashes', () => {
  it('reports a missing checkout as { ok: false, missing: true } with the reason', () => {
    const check = { ok: false, missing: true, reason: 'pf2e data directory /nowhere not found' };
    expect(loadPf2eDescriptionHashes({ check })).toMatchObject({ ok: false, missing: true, reason: check.reason });
  });
  it('reports a wrong-version checkout as not ok without reading it', () => {
    const check = { ok: false, reason: 'is pf2e 1.0, expected 8.7.2' };
    expect(loadPf2eDescriptionHashes({ check })).toMatchObject({ ok: false, reason: check.reason });
    expect(loadPf2eDescriptionHashes({ check }).missing).toBeUndefined();
  });
});
