import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseSaveAbility, describeNpcAbility } from '../scripts/npc-ability-parse.mjs';
import { extractOutcomeEffects, describeOutcomeEffect } from '../scripts/npc-save-outcome-parse.mjs';
import {
  setSpellEffectIndex, loadSpellEffectIndex, hasSpellEffect, parseRandomTable,
  evaluateRandomTableRoll, announceRandomTableRoll, unresolvableSpells,
} from '../scripts/npc-random-table.mjs';

// #988: the randomTable shape, against Draxie Dust's real text.
const { entries } = JSON.parse(readFileSync(new URL('./fixtures/npc-save-ability-slice.json', import.meta.url), 'utf8'));
const real = (actor, name) => {
  const e = entries.find((x) => x.actor === actor && x.name === name);
  return { ...e.item, name: e.name };
};
const draxie = () => real('Draxie', 'Draxie Dust');
const withText = (html) => ({ ...draxie(), system: { ...draxie().system, description: { value: html } } });
const DUST = draxie().system.description.value;

beforeEach(() => setSpellEffectIndex([]));

describe('randomTable recognition (#988)', () => {
  it('Draxie Dust is not offered while the pack has no Charm/Sleep effect item (owner policy)', () => {
    expect(parseSaveAbility(draxie())).toBeNull();
  });

  it('is auto with a four-entry table once both spell effects resolve (real text)', () => {
    setSpellEffectIndex(['Spell Effect: Charm', 'Spell Effect: Sleep']);
    const d = parseSaveAbility(draxie());
    expect(d.mode).toBe('auto');
    expect(d.family).toBe('randomTable');
    expect(d.random.die).toBe(4);
    expect(d.random.entries).toHaveLength(4);
    expect(d.random.entries[0].outcome.effects[0]).toMatchObject({ kind: 'spellEffect', spellName: 'Charm', resolvable: true });
    expect(d.random.entries[1].outcome.effects).toEqual([{ kind: 'memoryLoss', scope: 'lastMinutes:5' }]);
    expect(d.random.entries[3].outcome.conditions).toEqual([
      { slug: 'stupefied', value: 2, durationSeconds: 60 },
      { slug: 'slowed', value: 1, durationSeconds: 60 },
    ]);
    expect(d.degrees.success.none).toBe(true);
    expect(d.degrees.failure.randomTable).toBe(true);
    expect(d.rechargeFormula).toBe('1d4');
    expect(describeNpcAbility(d)).toContain('random effect (d4)');
  });

  it('resolvability follows the live index, not a cached parse (Review Focus)', () => {
    setSpellEffectIndex(['Spell Effect: Charm', 'Spell Effect: Sleep']);
    expect(parseSaveAbility(draxie()).mode).toBe('auto');
    setSpellEffectIndex(['Spell Effect: Charm']);
    expect(parseSaveAbility(draxie())).toBeNull();
  });

  it('reports which spells block the ability', () => {
    const random = parseRandomTable(DUST, (html) => ({ none: false, conditions: [], penalties: [], effects: html.includes('Sleep') ? [{ kind: 'spellEffect', spellName: 'Sleep', resolvable: false }] : [] }));
    expect(unresolvableSpells(random)).toEqual(['Sleep']);
  });

  it('rejects a die/list-count mismatch', () => {
    const html = DUST.replace(/<li>The target takes the effects of a[\s\S]*?<\/li>\n/, '');
    expect(parseRandomTable(html, () => ({ conditions: [] }))).toBeNull();
    expect(parseSaveAbility(withText(html))?.random).toBeUndefined();
  });

  it('keeps the ability reportOnly when one list entry does not parse', () => {
    setSpellEffectIndex(['Spell Effect: Charm', 'Spell Effect: Sleep']);
    const html = DUST.replace('loses its last 5 minutes of memory', 'turns into a frog');
    const d = parseSaveAbility(withText(html));
    expect(d.random).toBeUndefined();
    expect(d.mode).toBe('reportOnly');
  });

  it('does not treat Hallucinogenic Cloud as a random table (per-round roll)', () => {
    const d = parseSaveAbility(real('Basidirond', 'Hallucinogenic Cloud'));
    expect(d?.random).toBeUndefined();
    expect(d?.mode).not.toBe('auto');
  });

  it('parses the last-N-minutes memory loss grammar', () => {
    const r = extractOutcomeEffects('The target loses its last 5 minutes of memory.');
    expect(r.effects).toEqual([{ kind: 'memoryLoss', scope: 'lastMinutes:5' }]);
    expect(describeOutcomeEffect(r.effects[0])).toBe('loses its last 5 minutes of memory');
  });
});

describe('spell-effect index (#988)', () => {
  afterEach(() => { delete globalThis.game; });
  it('loads names from the pack index', async () => {
    globalThis.game = { packs: { get: (id) => (id === 'pf2e.spell-effects' ? { getIndex: async () => [{ name: 'Spell Effect: Mage Armor' }] } : null) } };
    await loadSpellEffectIndex();
    expect(hasSpellEffect('Mage Armor')).toBe(true);
    expect(hasSpellEffect('Charm')).toBe(false);
  });
});

describe('random-table roll (#988)', () => {
  afterEach(() => { delete globalThis.Roll; });
  const random = { die: 4, entries: [1, 2, 3, 4].map((i) => ({ index: i, text: `entry ${i}`, outcome: {} })) };
  it('evaluates once and announces with the ability name', async () => {
    const toMessage = vi.fn(async () => {});
    const ctor = vi.fn(function () { this.evaluate = async () => ({ total: 3, toMessage }); });
    globalThis.Roll = ctor;
    const rolled = await evaluateRandomTableRoll(random);
    expect(ctor).toHaveBeenCalledTimes(1);
    expect(ctor).toHaveBeenCalledWith('1d4');
    expect(rolled.entry.index).toBe(3);
    await announceRandomTableRoll(rolled, 'Draxie Dust');
    expect(toMessage).toHaveBeenCalledWith({ flavor: 'Draxie Dust: entry 3' });
  });
  it('returns null when the roll throws', async () => {
    globalThis.Roll = function () { this.evaluate = async () => { throw new Error('boom'); }; };
    expect(await evaluateRandomTableRoll(random)).toBeNull();
  });
});
