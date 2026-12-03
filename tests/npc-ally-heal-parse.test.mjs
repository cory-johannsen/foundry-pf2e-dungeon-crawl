// tests/npc-ally-heal-parse.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { parseSelfAbility, describeNpcSelfAbility } from '../scripts/npc-self-parse.mjs';

// #1056: every row below is the REAL compiled Dero Medicine text from the
// coverage slice fixture (or that text with one edit, for the rejections).
const { entries } = JSON.parse(
  readFileSync(new URL('./fixtures/npc-self-ability-slice.json', import.meta.url), 'utf8'),
);
const rows = entries.filter((e) => e.name === 'Dero Medicine');
const real = (actor) => rows.find((e) => e.actor === actor).item;
const edited = (actor, fn) => {
  const item = structuredClone(real(actor));
  item.system.description.value = fn(item.system.description.value);
  return item;
};

describe('parseSelfAbility -- allyHeal (Dero Medicine, #1056)', () => {
  it('has the five Dero Medicine fixture rows', () => {
    expect(rows.length).toBe(5);
  });

  it.each([
    ['Dero Magister', '2d8+10', 'Compendium.pf2e.bestiary-effects.Item.vqKBIflXiAmCx5QQ'],
    ['Dero Stalker', '2d8', 'Compendium.pf2e.bestiary-effects.Item.vqKBIflXiAmCx5QQ'],
    ['Deg', '3d8+18', 'Compendium.pf2e.bestiary-effects.Item.tVw3srxbsQ8PjBfy'],
    ['Dero Sentry', '2d8+10', 'Compendium.pf2e.bestiary-effects.Item.vqKBIflXiAmCx5QQ'],
    ['Zovi', '2d8+14', 'Compendium.pf2e.bestiary-effects.Item.vqKBIflXiAmCx5QQ'],
  ])('recognizes %s with its own formula %s', (actor, formula, effectUuid) => {
    const parsed = parseSelfAbility(real(actor));
    expect(parsed).toMatchObject({
      family: 'allyHeal',
      cost: 1,
      requirements: [{ type: 'wearing', name: 'cytillesh toolkit' }, { type: 'handFree' }],
    });
    expect(parsed.params.formula).toBe(formula);
    expect(parsed.params.reach).toBe('melee');
    expect(parsed.params.rider).toMatchObject({ effectUuid, durationSeconds: 3600, immuneTo: 'Dero Medicine' });
  });

  it('rejects an extra unmodeled sentence', () => {
    expect(parseSelfAbility(edited('Dero Stalker', (h) => h.replace('Dero Medicine.</p>', 'Dero Medicine. The target is also sickened 1.</p>')))).toBeNull();
  });

  it('rejects a different immunity name', () => {
    expect(parseSelfAbility(edited('Dero Stalker', (h) => h.replace('immune to Dero Medicine', 'immune to Healing')))).toBeNull();
  });

  it('rejects a missing @UUID link', () => {
    expect(parseSelfAbility(edited('Dero Stalker', (h) => h.replace(/<p>@UUID[^<]*<\/p>/, '')))).toBeNull();
  });

  it('rejects a link outside bestiary-effects', () => {
    expect(parseSelfAbility(edited('Dero Stalker', (h) => h.replace('bestiary-effects', 'spell-effects')))).toBeNull();
  });

  it('rejects a second @Damage', () => {
    expect(parseSelfAbility(edited('Dero Stalker', (h) => h.replace('Hit Points}. For', 'Hit Points} and @Damage[1d6[healing]]. For')))).toBeNull();
  });

  it('rejects a heal-only text without the rider', () => {
    expect(parseSelfAbility(edited('Dero Stalker', (h) => h.replace(/ For 1 hour[^<]*/, '')))).toBeNull();
  });

  it('describes a self target', () => {
    const d = parseSelfAbility(real('Dero Stalker'));
    expect(describeNpcSelfAbility(d, { targetHp: { value: 12, max: 40 } })).toBe(
      'heals itself for 2d8 (HP 12/40); gives slashing weakness 2 for 1 hour',
    );
  });

  it('describes an ally target by name', () => {
    const d = parseSelfAbility(real('Dero Magister'));
    expect(describeNpcSelfAbility(d, { allyNames: ['Dero Stalker'], targetHp: { value: 5, max: 30 } })).toBe(
      'heals Dero Stalker for 2d8+10 (HP 5/30); gives slashing weakness 2 for 1 hour',
    );
  });
});
