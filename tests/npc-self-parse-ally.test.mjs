// tests/npc-self-parse-ally.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { parseSelfAbility, describeNpcSelfAbility } from '../scripts/npc-self-parse.mjs';

// #981: ally-targeting buffs. The area family is pinned to real compiled
// text from the coverage slice (the same fixture #934 uses); inline items
// are labelled synthetic variants of the real sentence shape.
const { entries } = JSON.parse(
  readFileSync(new URL('./fixtures/npc-self-ability-slice.json', import.meta.url), 'utf8'),
);
function real(actor, name) {
  const entry = entries.find((e) => e.actor === actor && e.name === name);
  if (!entry) throw new Error(`fixture has no ${actor}: ${name}`);
  return entry.item;
}

const EFFECT = 'Compendium.pf2e.bestiary-effects.Item.Yqq4AkZ9lrm4CcID';
function makeAllyItem(description, { cost = 1, frequency = null } = {}) {
  return {
    type: 'action',
    name: 'Test Ability',
    system: { actionType: { value: 'action' }, actions: { value: cost }, traits: { value: [] }, frequency, selfEffect: null, description: { value: description } },
  };
}

describe('allyEffectArea (#981)', () => {
  it('recognizes an emanation buff with an ancestry filter that includes self (Battle Cry, real text)', () => {
    const parsed = parseSelfAbility(real('Orc Commander', 'Battle Cry'));
    expect(parsed).toMatchObject({ family: 'allyEffectArea', cost: 1 });
    expect(parsed.params).toEqual({
      shape: 'emanation', distanceFeet: 60, includeSelf: true,
      filters: [{ type: 'ancestryOrTrait', value: 'orc' }], effectUuid: EFFECT,
    });
  });

  it('recognizes a level-bound ancestry filter that excludes self (Take Them Down!, real text; a flavor sentence precedes the mechanic)', () => {
    const parsed = parseSelfAbility(real('Hryngar Taskmaster', 'Take Them Down!'));
    expect(parsed.family).toBe('allyEffectArea');
    expect(parsed.params).toMatchObject({
      distanceFeet: 20, includeSelf: false,
      filters: [{ type: 'ancestryOrTrait', value: 'hryngar' }, { type: 'levelAtMost', value: 'self' }],
    });
  });

  it('recognizes an unfiltered group ("themself and all allies") and a level-only filter ("allied creatures of equal or lower level")', () => {
    expect(parseSelfAbility(real('Worknesh', 'Battle Cry')).params).toMatchObject({ includeSelf: true, filters: [] });
    expect(parseSelfAbility(real('Kitari Lambossa', 'No Quarter!')).params.filters).toEqual([{ type: 'levelAtMost', value: 'self' }]);
  });

  it('returns null for an unsupported subject restriction ("who can hear them", real text)', () => {
    expect(parseSelfAbility(real('Orc Commander (BB)', 'Battle Cry'))).toBeNull();
    const synthetic = makeAllyItem(`<p>All allies within 30 feet who hear and understand this order gain a +1 status bonus.</p><p>@UUID[${EFFECT}]{Effect: X}</p>`);
    expect(parseSelfAbility(synthetic)).toBeNull();
  });

  it('returns null for more than one linked effect', () => {
    const item = makeAllyItem(`<p>The commander gives themself and all allies within 30 feet a +1 status bonus.</p><p>@UUID[${EFFECT}]{Effect: A}</p><p>@UUID[Compendium.pf2e.bestiary-effects.Item.u1Z7i2RyL6Sd9OVU]{Effect: B}</p>`);
    expect(parseSelfAbility(item)).toBeNull();
  });

  it('returns null for a non-emanation template, an inline save, or a trailing rider', () => {
    const burst = makeAllyItem(`<p>The commander gives themself and all orc allies within @Template[burst|distance:30]{30 feet} a +1 status bonus.</p><p>@UUID[${EFFECT}]{Effect: A}</p>`);
    expect(parseSelfAbility(burst)).toBeNull();
    const save = makeAllyItem(`<p>The commander gives themself and all orc allies within 30 feet a +1 status bonus unless they fail a @Check[will|dc:20] save.</p><p>@UUID[${EFFECT}]{Effect: A}</p>`);
    expect(parseSelfAbility(save)).toBeNull();
    const rider = makeAllyItem(`<p>The commander gives themself and all orc allies within 30 feet a +1 status bonus. The commander can't use this action again for 1 minute.</p><p>@UUID[${EFFECT}]{Effect: A}</p>`);
    expect(parseSelfAbility(rider)).toBeNull();
  });

  it('keeps existing self-only classification untouched (an ability that names no allies)', () => {
    expect(parseSelfAbility(real('Skeleton Infantry', 'Form a Phalanx')).family).toBe('selfEffectAction');
  });

});
