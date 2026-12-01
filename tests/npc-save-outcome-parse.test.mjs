import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseDegreeBlock, parseSaveAbility } from '../scripts/npc-ability-parse.mjs';
import { extractOutcomeEffects, describeOutcomeEffect } from '../scripts/npc-save-outcome-parse.mjs';

// #987: the custom save-outcome grammar, against the real ability texts.

const block = (html, opts = { effects: true }) => parseDegreeBlock(html, opts);
const { entries } = JSON.parse(readFileSync(new URL('./fixtures/npc-save-ability-slice.json', import.meta.url), 'utf8'));
const real = (actor, name) => {
  const e = entries.find((x) => x.actor === actor && x.name === name);
  return parseSaveAbility({ ...e.item, name: e.name });
};

describe('new outcome grammar (#987)', () => {
  it('recognizes wasteActions (Do a Jig!, real text)', () => {
    const parsed = block('<p>The target must waste 1 action on its next turn dancing.</p>');
    expect(parsed.effects).toEqual([{ kind: 'wasteActions', n: 1, window: 'nextTurn' }]);
    expect(block('<p>The target must waste 2 actions on its next turn dancing.</p>').effects[0].n).toBe(2);
  });

  it('recognizes restrictActions (Drown, real text)', () => {
    const parsed = block('<p>The target is holding its breath. The only action it can take is to attempt a Fortitude save against Drown to expel the water, which is a single action.</p>');
    expect(parsed.effects).toContainEqual({ kind: 'restrictActions', onlyActions: [{ type: 'save', save: 'fortitude', dc: null }], endsOn: 'saveSuccess' });
    expect(parsed.effects).toContainEqual(expect.objectContaining({ kind: 'breath', holdBreath: true }));
  });

  it('recognizes nextRollModifier (Mask of Fate Success, real text)', () => {
    const parsed = block('<p>The target takes a –1 status penalty to the next saving throw it attempts within the next minute against a divine effect from a divine warden of Pharasma or worshipper of Pharasma.</p>');
    expect(parsed.penalties).toEqual([]);
    expect(parsed.effects).toEqual([
      expect.objectContaining({ kind: 'nextRollModifier', selector: 'saving-throw', type: 'status', value: -1, windowSeconds: 60, predicate: ['item:trait:divine'] }),
    ]);
    // #1348: the Pharasma restriction is enforced (origin deity / servant marker), not a note.
    expect(parsed.effects[0].originDeity).toBe('pharasma');
    expect(parsed.effects[0].note).toBeNull();
  });

  it('keeps an origin it cannot test as a note (no deity pattern)', () => {
    const parsed = block('<p>The target takes a –1 status penalty to the next saving throw it attempts within the next minute against a divine effect from a lich.</p>');
    expect(parsed.effects[0].originDeity).toBeUndefined();
    expect(parsed.effects[0].note).toMatch(/lich/);
  });

  it('recognizes rollTwiceModifier, scope nextOne (Mask of Fate Failure, real text)', () => {
    const parsed = block('<p>For the next saving throw the target attempts within the next minute against a divine effect from a divine warden of Pharasma or worshipper of Pharasma, it rolls twice and takes the worse result.</p>');
    expect(parsed.effects).toEqual([expect.objectContaining({ kind: 'rollTwiceModifier', mode: 'worse', scope: 'nextOne', selector: 'saving-throw', windowSeconds: 60, originDeity: 'pharasma' })]);
  });

  it('turns "As failure, but ... all applicable saving throws" into scope allWithinWindow (Mask of Fate Critical Failure)', () => {
    const d = real('Divine Warden of Pharasma', 'Mask of Fate');
    expect(d.mode).toBe('auto');
    expect(d.degrees.failure.effects[0].scope).toBe('nextOne');
    expect(d.degrees.criticalFailure.effects).toEqual([expect.objectContaining({ kind: 'rollTwiceModifier', scope: 'allWithinWindow', windowSeconds: 60 })]);
    // The reference must not mutate the failure degree.
    expect(d.degrees.failure.effects[0].scope).toBe('nextOne');
  });

  it('recognizes damageTypeCurse with suppressible, and the retimed "As success" degrees (All Becomes Flame, real text)', () => {
    const parsed = block('<p>The creature is cursed for 1 round. While cursed, any damage the cursed creature would deal by any means becomes fire damage, regardless of the original damage type. The cursed creature can temporarily suppress the curse for 1 round as an action.</p>');
    expect(parsed.effects).toEqual([{ kind: 'damageTypeCurse', to: 'fire', durationSeconds: 6, suppressible: true }]);
    const d = real('Cinder Dragon (Ancient)', 'All Becomes Flame');
    expect(d.mode).toBe('auto');
    expect(d.immuneSeconds).toBe(86400);
    expect(d.degrees.failure.effects[0]).toEqual(expect.objectContaining({ to: 'fire', durationSeconds: 3600 }));
    expect(d.degrees.criticalFailure.effects[0]).toEqual(expect.objectContaining({ to: 'fire', durationSeconds: 86400 }));
  });

  it('recognizes breath (Drown Failure/Critical Failure, real text)', () => {
    const critFailure = block('<p>The target falls @UUID[Compendium.pf2e.conditionitems.Item.Unconscious] and begins suffocating. If the target succeeds at its Fortitude save while suffocating, it coughs up the water and can breathe again.</p>');
    expect(critFailure.conditions).toEqual([expect.objectContaining({ slug: 'unconscious' })]);
    expect(critFailure.effects).toEqual([{ kind: 'breath', holdBreath: false, suffocating: true, escape: { save: 'fortitude', dc: null } }]);
  });

  it('recognizes memoryLoss, with the condition beside it (Extract Memory, real text)', () => {
    expect(block('<p>The creature loses the target memory.</p>').effects).toEqual([{ kind: 'memoryLoss', scope: 'targetMemory' }]);
    const failure = block('<p>The creature loses the target memory and is @UUID[Compendium.pf2e.conditionitems.Item.Confused] for 1 minute.</p>');
    expect(failure.effects).toHaveLength(1);
    expect(failure.conditions).toEqual([expect.objectContaining({ slug: 'confused', durationSeconds: 60 })]);
  });

  it('recognizes forcedMove and traitEdit per the spec grammar', () => {
    expect(block('<p>The creature is pushed 10 feet away from the dragon.</p>').effects).toEqual([{ kind: 'forcedMove', op: 'push', feet: 10, directionFrom: 'source' }]);
    expect(block('<p>The creature is pulled 15 feet toward the dragon.</p>').effects).toEqual([{ kind: 'forcedMove', op: 'pull', feet: 15, directionFrom: 'source' }]);
    const edit = block('<p>The creature gains resistance 5 to fire for 1 minute.</p>');
    expect(edit.effects).toEqual([{ kind: 'traitEdit', resistances: [{ type: 'fire', value: 5 }], weaknesses: [], immunities: [], durationSeconds: 60 }]);
    expect(block('<p>The creature gains weakness 5 to cold for 1 round.</p>').effects[0].weaknesses).toEqual([{ type: 'cold', value: 5 }]);
    expect(block('<p>The creature becomes immune to fire for 1 hour.</p>').effects[0].immunities).toEqual([{ type: 'fire' }]);
  });

  it('keeps an ability reportOnly when a sentence matches none of the patterns, or an effect trait is unknown', () => {
    expect(block('<p>The target must waste 1 action on its next turn dancing. It also sings a song.</p>')).toBeNull();
    expect(block('<p>The target takes a -1 status penalty to the next saving throw it attempts within the next minute against a pharasmic effect.</p>')).toBeNull();
    expect(block('<p>The creature is cursed for 1 round. While cursed, any spells it casts gain the fire trait.</p>')).toBeNull();
    expect(real('Ravener', 'All Becomes Flame').mode).toBe('reportOnly');
  });

  it('only extracts effects when asked (strike-plus follow-ups keep their old behavior)', () => {
    expect(block('<p>The target must waste 1 action on its next turn dancing.</p>', {})).toBeNull();
  });

  it('an unknown "As failure, but ..." suffix still fails, and a scope change with nothing to scope is null', () => {
    expect(block('<p>As failure, but the misfortune effect applies to all applicable saving throws.</p>')).toEqual({
      ref: { degree: 'failure', durationSeconds: null, conditions: [], scopeAll: true },
    });
    expect(block('<p>As failure, but it also rains.</p>')).toBeNull();
  });

  it('describes each kind deterministically', () => {
    const { effects } = extractOutcomeEffects('The target must waste 2 actions on its next turn dancing.');
    expect(describeOutcomeEffect(effects[0])).toBe('waste 2 actions next turn');
    expect(describeOutcomeEffect({ kind: 'forcedMove', op: 'push', feet: 10 })).toBe('pushed 10 ft');
  });

  it('Do a Jig! and Drown are automatic with their summaries (real abilities)', () => {
    expect(real('Gnome Bard', 'Do a Jig!').mode).toBe('auto');
    const drown = real('Sarglagon', 'Drown');
    expect(drown.mode).toBe('auto');
    expect(drown.degrees.success.conditions).toEqual([expect.objectContaining({ slug: 'sickened', value: 1 })]);
    expect(drown.degrees.failure.effects.map((e) => e.kind).sort()).toEqual(['breath', 'restrictActions']);
  });
});
