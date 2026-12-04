// tests/audit-check-heals.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { auditCheckHeals } from '../tools/audit-check-heals.mjs';

// #1176: the pure half of the Tinker audit, over the real fixture abilities.
const { entries } = JSON.parse(readFileSync(new URL('./fixtures/npc-self-ability-slice.json', import.meta.url), 'utf8'));
const tinkers = entries.filter((e) => /Tinker$/.test(e.name));
const actors = tinkers.map((e) => ({ name: e.actor, items: [e.item] }));

describe('auditCheckHeals', () => {
  it('reports every fixture Tinker ability as modeled', () => {
    const rows = auditCheckHeals(actors);
    expect(rows.map((r) => `${r.creature}: ${r.ability} -> ${r.parsed}/${r.reason}`)).toEqual([
      'Morlock: Instinctual Tinker -> checkHeal/recognized',
      'Morlock Engineer: Uncanny Tinker -> checkHeal/recognized',
      'Vool: Instinctual Tinker -> checkHeal/recognized',
      'Warped Brew Morlock: Instinctual Tinker -> checkHeal/recognized',
    ]);
  });

  it('reports a mutated text as unparsed with a reason', () => {
    const [entry] = tinkers;
    const mutated = { ...entry.item, system: { ...entry.item.system, description: { value: entry.item.system.description.value.replace('crafting|defense:fortitude', 'arcana|defense:fortitude') } } };
    const [row] = auditCheckHeals([{ name: 'Mutant', items: [mutated] }]);
    expect(row).toMatchObject({ creature: 'Mutant', parsed: null });
    expect(row.reason).toMatch(/Crafting vs the target's Fortitude DC/);
  });

  it('ignores unrelated actions and is deterministic', () => {
    const other = { type: 'action', name: 'Roar', system: { actions: { value: 1 }, description: { value: '<p>Roars.</p>' } } };
    expect(auditCheckHeals([{ name: 'Ogre', items: [other] }])).toEqual([]);
    expect(auditCheckHeals([...actors].reverse())).toEqual(auditCheckHeals(actors));
  });
});
