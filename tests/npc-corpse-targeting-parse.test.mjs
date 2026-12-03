// tests/npc-corpse-targeting-parse.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { recognizeCorpseTargeting, describeCorpseTargeting, standardArmorClass } from '../scripts/npc-corpse-targeting-parse.mjs';
import { parseSelfAbility, describeNpcSelfAbility, splitAbilityBlocks } from '../scripts/npc-self-parse.mjs';

// #1063: real compiled text (Font of Death / Necro Puppeteer rows from the
// #982 audit, the ravener husk's Ravenous Repast read from the pf2e packs).
const slice = JSON.parse(readFileSync(new URL('./fixtures/npc-corpse-targeting-slice.json', import.meta.url), 'utf8'));
const withText = (item, html) => ({ ...item, system: { ...item.system, description: { value: html } } });
const html = (item) => item.system.description.value;
const recognize = (item) => recognizeCorpseTargeting(item, { splitAbilityBlocks });

describe('Font of Death (#1063)', () => {
  const expected = [
    ['Agorron Guard', '10d10', 36],
    ['Graelar the Whisper', '10d12', 40],
    ['Kelganth', '11d12', 41],
    ['Sorvinaesen', '10d12', 36],
    ['Tomb Giant', '10d8', 32],
  ];
  it.each(expected)('%s parses with its own formula and DC', (sample, formula, dc) => {
    const row = slice['Font of Death'].find((r) => r.sample === sample);
    expect(recognize(row.item)).toEqual({
      family: 'corpseInfuse',
      params: { windowSeconds: 86400, releaseWindowSeconds: 3600, area: { shape: 'burst', feet: 15 }, formula, damageType: 'void', save: 'fortitude', dc },
    });
    expect(parseSelfAbility(row.item)).toMatchObject({ family: 'corpseInfuse', cost: 3, corpse: null, params: { formula, dc } });
  });

  const base = slice['Font of Death'][4].item;
  it('is null for edited text', () => {
    const t = html(base);
    for (const edited of [
      t.replace('24 hours', '48 hours'),
      t.replace('the past', 'the past minute and the past'),
      t.replace('</p>', ' It also heals.</p>'),
      t.replace('10d8[void]', '10d8[fire]'),
      t.replace('type:burst', 'type:cone'),
      t.replace('@Check[fortitude', '@Check[reflex'),
      t.replace('one hour', 'two hours').replace('next hour', 'next day'),
      t.replace('(from any distance)', '(within 30 feet)'),
      t.replace('10d8[void]|options:area-damage]', '10d8[void]|options:area-damage] plus @Damage[2d6[fire]]'),
    ]) expect(recognize(withText(base, edited))).toBeNull();
  });
  it('reads a changed burst size from the text rather than assuming it', () => {
    expect(recognize(withText(base, html(base).replace('distance:15', 'distance:20'))).params.area.feet).toBe(20);
  });
});

describe('Necro Puppeteer (#1063)', () => {
  it.each([['Resurrection Archdragon (Spellcaster)', '8d8', 43], ['Resurrection Dragon (Ancient, Spellcaster)', '6d8', 32]])('%s', (sample, formula, dc) => {
    const row = slice['Necro Puppeteer'].find((r) => r.sample === sample);
    expect(recognize(row.item)).toEqual({
      family: 'corpseMoveBlast',
      params: { rangeFeet: 60, moveFeet: 30, area: { shape: 'emanation', feet: 10 }, formula, damageType: 'void', save: 'reflex', dc },
    });
    expect(parseSelfAbility(row.item)).toMatchObject({ family: 'corpseMoveBlast', cost: 2, params: { formula, dc } });
  });
  it('is null for edited text', () => {
    const base = slice['Necro Puppeteer'][0].item;
    const t = html(base);
    for (const edited of [t.replace('emanation', 'burst'), t.replace('</p>', ' Then it Strides.</p>'), t.replace('dying creature', 'living creature'), t.replace('[reflex', '[fortitude')]) {
      expect(recognize(withText(base, edited))).toBeNull();
    }
    expect(recognize(withText(base, t.replace('60 feet', '120 feet'))).params.rangeFeet).toBe(120);
  });
});

describe('Ravenous Repast (#1063)', () => {
  const item = slice['Ravenous Repast'][0].item;
  it('parses the ravener husk text', () => {
    expect(recognize(item)).toEqual({
      family: 'corpseStrikeTransform',
      params: { windowSeconds: 60, minLevel: 15, requiredTrait: 'holy', flatDc: 5, strike: 'jaws', transformInto: 'Ravener' },
    });
    expect(parseSelfAbility(item)).toMatchObject({
      family: 'corpseStrikeTransform', cost: 3, frequency: { max: 1, per: 'day', value: 1 },
      params: { minLevel: 15, flatDc: 5, windowSeconds: 60 },
    });
  });
  it('is null when the flat-check sentence is missing or the text is edited', () => {
    const t = html(item);
    for (const edited of [
      t.replace(/ The ravener attempts[^<]*/, ''),
      t.replace('1 minute', '1 hour'),
      t.replace('was holy', 'was unholy'),
      t.replace('jaws', 'claw'),
      t.replace('</p>', ' It then Strides.</p>'),
    ]) expect(recognize(withText(item, edited))).toBeNull();
  });
});

describe('describe and AC table (#1063)', () => {
  it('deterministic summaries', () => {
    expect(describeNpcSelfAbility({ family: 'corpseMoveBlast', params: { formula: '6d8', area: { feet: 10 }, moveFeet: 30, damageType: 'void' } }, { blast: { enemies: 2, allies: 0 } }))
      .toBe('moves a corpse 30 ft and blasts 6d8 void in 10 ft (~2 enemies, 0 allies)');
    expect(describeNpcSelfAbility({ family: 'corpseInfuse', params: {} })).toBe('infuse a fresh corpse');
    expect(describeNpcSelfAbility({ family: 'corpseRelease', params: { formula: '10d8', damageType: 'void' } }, { blast: { enemies: 3, allies: 0 } }))
      .toBe('release the infused corpse: 10d8 void burst (~3 enemies)');
    expect(describeNpcSelfAbility({ family: 'corpseStrikeTransform', params: { flatDc: 5 } })).toBe('feed on a holy corpse and attempt to become a ravener (flat DC 5)');
    expect(describeCorpseTargeting).toBeTypeOf('function');
  });
  it('GM Core standard AC anchors', () => {
    expect(standardArmorClass(15)).toBe(36);
    expect(standardArmorClass(0)).toBe(15);
    expect(standardArmorClass(-1)).toBe(14);
    expect(standardArmorClass(24)).toBe(50);
    expect(standardArmorClass(99)).toBe(50);
  });
});
