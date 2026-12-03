// tests/npc-area-heal.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { parseSelfAbility, describeNpcSelfAbility } from '../scripts/npc-self-parse.mjs';
import { auraRadiusFeet } from '../scripts/npc-area-heal.mjs';

// #1057: every row is the REAL compiled Halo Pulse text from the coverage
// slice fixture (or that text with one edit, for the rejections).
const { entries } = JSON.parse(
  readFileSync(new URL('./fixtures/npc-self-ability-slice.json', import.meta.url), 'utf8'),
);
const rows = entries.filter((e) => e.name === 'Halo Pulse');
const real = (actor) => rows.find((e) => e.actor === actor).item;
const edited = (actor, fn) => {
  const item = structuredClone(real(actor));
  item.system.description.value = fn(item.system.description.value);
  return item;
};

describe('parseSelfAbility -- areaHeal (Halo Pulse, #1057)', () => {
  it('has the four Halo Pulse fixture rows', () => {
    expect(rows.length).toBe(4);
  });

  it.each([
    ['Empyreal Archdragon', '11d8', 46],
    ['Empyreal Dragon (Adult, Spellcaster)', '7d8', 34],
    ['Empyreal Dragon (Ancient)', '9d8', 41],
    ['Empyreal Dragon (Young, Spellcaster)', '5d8', 29],
  ])('recognizes %s: Restoration %s and Repulsion DC %i', (actor, formula, dc) => {
    const parsed = parseSelfAbility(real(actor));
    expect(parsed).toMatchObject({ family: 'areaHeal', cost: 2, rechargeFormula: '1d4', requirements: [] });
    expect(parsed.params.aura).toBe('Inspiring Presence');
    expect(parsed.params.effects).toEqual([
      { name: 'Repulsion', kind: 'pushOut', save: 'fortitude', dc },
      { name: 'Restoration', kind: 'heal', formula, recipients: 'allCreatures' },
    ]);
  });

  it('drops Restriction (will save, slowed) but keeps the other effects', () => {
    const parsed = parseSelfAbility(real('Empyreal Archdragon'));
    expect(parsed.params.effects.map((e) => e.name)).toEqual(['Repulsion', 'Restoration']);
  });

  it('drops only an effect that is not exactly the closed shape', () => {
    const parsed = parseSelfAbility(edited('Empyreal Dragon (Ancient)', (h) => h.replace('Each creature recovers', 'Each ally recovers')));
    expect(parsed.params.effects.map((e) => e.name)).toEqual(['Repulsion']);
  });

  it('rejects an ability with a second healing enricher inside Restoration', () => {
    const parsed = parseSelfAbility(
      edited('Empyreal Dragon (Young, Spellcaster)', (h) => h.replace('{5d8 Hit Points}.', '{5d8 Hit Points} and @Damage[1d6[healing]].')),
    );
    expect(parsed.params.effects.map((e) => e.name)).toEqual(['Repulsion']);
  });

  it('is null when no effect is modelable', () => {
    const none = edited('Empyreal Dragon (Young, Spellcaster)', (h) =>
      h.replace(/<ul>[\s\S]*<\/ul>/, '<ul><li><strong>Restriction</strong> Creatures are slowed.</li></ul>'));
    expect(parseSelfAbility(none)).toBeNull();
  });

  it('is null without the recharge sentence (would be spammable)', () => {
    expect(parseSelfAbility(edited('Empyreal Dragon (Young, Spellcaster)', (h) => h.replace(/<p>The dragon can't use[^]*?<\/p>/, '')))).toBeNull();
  });

  it('is null with extra unmodeled prose', () => {
    expect(parseSelfAbility(edited('Empyreal Dragon (Young, Spellcaster)', (h) => `${h}<p>The dragon also flies.</p>`))).toBeNull();
  });

  it('describes the descriptor deterministically', () => {
    const parsed = parseSelfAbility(real('Empyreal Archdragon'));
    expect(describeNpcSelfAbility(parsed, {})).toBe('area effect on the Inspiring Presence aura: Repulsion, Restoration');
  });
});

describe('auraRadiusFeet', () => {
  const aura = (radius) => ({
    name: 'Inspiring Presence',
    type: 'action',
    system: { rules: [{ key: 'Aura', radius, effects: [] }], description: { value: '<p>60 feet.</p>' } },
  });
  it('reads the Aura rule radius from the named item', () => {
    expect(auraRadiusFeet({ items: [aura(60)] }, 'Inspiring Presence')).toBe(60);
    expect(auraRadiusFeet({ items: [aura(40)] }, 'inspiring presence')).toBe(40);
  });
  it('falls back to "N feet." in the description', () => {
    const item = { name: 'Inspiring Presence', system: { rules: [], description: { value: '<p>40 feet.</p>\n<p>The mere sight...</p>' } } };
    expect(auraRadiusFeet({ items: [item] }, 'Inspiring Presence')).toBe(40);
  });
  it('is null for a creature without the aura item or with no readable radius', () => {
    expect(auraRadiusFeet({ items: [] }, 'Inspiring Presence')).toBeNull();
    expect(auraRadiusFeet({}, 'Inspiring Presence')).toBeNull();
    const bad = { name: 'Inspiring Presence', system: { rules: [], description: { value: '<p>Motivating.</p>' } } };
    expect(auraRadiusFeet({ items: [bad] }, 'Inspiring Presence')).toBeNull();
  });
});
