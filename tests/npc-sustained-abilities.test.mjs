// tests/npc-sustained-abilities.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { SUSTAINED_ABILITIES, findSustainedAbility } from '../scripts/npc-sustained-abilities.mjs';
import { parseSaveAbility, describeNpcAbility, KNOWN_CONDITION_SLUGS } from '../scripts/npc-ability-parse.mjs';

// #1102: the reviewed sustainable-ability table, checked against the real
// compendium text in the committed slice (same contract as #935's overrides).
const { entries } = JSON.parse(
  readFileSync(new URL('./fixtures/npc-save-ability-slice.json', import.meta.url), 'utf8'),
);
const withName = (entry) => ({ ...entry.item, name: entry.name });
const find = (actor, name) => entries.find((e) => e.actor === actor && e.name === name);
const parsed = (actor, name) => parseSaveAbility(withName(find(actor, name)));

describe('SUSTAINED_ABILITIES (#1102)', () => {
  it('every entry matches its real fixture items, which still read as reviewed', () => {
    for (const entry of SUSTAINED_ABILITIES) {
      const matches = entries.filter((e) => e.name === entry.name);
      expect(matches.length, entry.name).toBeGreaterThan(0);
      for (const m of matches) {
        const d = parseSaveAbility(withName(m));
        expect(d?.family, `${m.actor}: ${m.name}`).toBe('sustained');
        expect(d.mode).toBe('auto');
        expect(d.save).toBe(entry.save);
      }
    }
  });

  it('every entry is four concrete degrees of known conditions', () => {
    for (const entry of SUSTAINED_ABILITIES) {
      for (const key of ['criticalSuccess', 'success', 'failure', 'criticalFailure']) {
        const d = entry.descriptor.degrees[key];
        const n = d.conditions.length + (d.effects?.length ?? 0);
        expect(d.none ? n === 0 : n > 0, `${entry.name} ${key}`).toBe(true);
        for (const c of d.conditions) expect(KNOWN_CONDITION_SLUGS).toContain(c.slug);
      }
      expect(entry.descriptor.sustain, entry.name).toBeTruthy();
    }
  });

  it('the four fixture abilities were reportOnly without the table (an entry never replaces a working parse)', () => {
    for (const entry of SUSTAINED_ABILITIES) {
      for (const m of entries.filter((e) => e.name === entry.name)) {
        expect(['reportOnly', undefined], `${m.actor}: ${m.name}`).toContain(parseSaveAbility(m.item)?.mode);
      }
    }
  });

  it('Haunting Melody: 60-ft emanation, living/undead, mindless kept, psychopomps immune, 24 h immunity on a success', () => {
    const d = parsed('Nosoi', 'Haunting Melody');
    expect(d.shape).toEqual({ areaType: 'emanation', distanceFeet: 60 });
    expect(d.save).toBe('will');
    expect(d.dc).toBe(18);
    expect(d.targetFilter.excludeTraits).toEqual(['psychopomp']);
    expect(d.targeting).toEqual({ allowModes: ['living', 'undead'], affectsMindless: true });
    expect(d.sustain).toMatchObject({ expiry: 'actorNextTurnEnd', repeatsWithoutSave: true, actionName: 'Sustain' });
    expect(d.compulsion).toEqual({ kind: 'moveToward', criticalFailureOnly: true, endsOnAttack: true });
    expect(d.degrees.success).toMatchObject({ none: true, immuneSeconds: 86400 });
    expect(d.degrees.failure.conditions).toEqual([{ slug: 'fascinated', value: null, durationSeconds: 'actorNextTurnEnd' }]);
    expect(d.degrees.criticalFailure.conditions[0].slug).toBe('fascinated');
  });

  it('Soul Scream: non-aberration 10-ft emanation, 6 rounds, escalating Stupefied', () => {
    const d = parsed('Irnakurse', 'Soul Scream');
    expect(d.shape).toEqual({ areaType: 'emanation', distanceFeet: 10 });
    expect(d.dc).toBe(28);
    expect(d.targetFilter.excludeTraits).toEqual(['aberration']);
    expect(d.sustain).toMatchObject({ maxRounds: 6, repeatsWithoutSave: true });
    expect(d.escalation).toEqual({ condition: 'stupefied', perFail: 1, perCritFail: 2, max: 4 });
    expect(d.degrees.criticalSuccess).toMatchObject({ none: true, immuneSeconds: 86400 });
    expect(d.degrees.success.conditions).toEqual([{ slug: 'stupefied', value: 1, durationSeconds: 6 }]);
    expect(d.degrees.failure.conditions[0]).toMatchObject({ slug: 'stupefied', value: 1 });
    expect(d.degrees.criticalFailure.conditions[0]).toMatchObject({ slug: 'stupefied', value: 2 });
  });

  it('Hypnosis: 30-ft emanation, Will DC 21, drops carried items on a critical failure, Sustain a Spell', () => {
    const d = parsed('Lunar Naga', 'Hypnosis');
    expect(d.shape).toEqual({ areaType: 'emanation', distanceFeet: 30 });
    expect(d.dc).toBe(21);
    expect(d.sustain.actionName).toBe('Sustain a Spell');
    expect(d.compulsion).toEqual({ kind: 'moveToward', stayWithin: 30, onlyIfSourceMoved: true, endsOnAttack: true });
    expect(d.degrees.criticalFailure.effects).toEqual([{ kind: 'dropHeldItems' }]);
    expect(d.degrees.failure.effects).toBeUndefined();
  });

  it('Mark Target: Reflex DC 30, a failed save grants the venator\'s mark; dismissible; 5 trusted allies', () => {
    const d = parsed('Venator', 'Mark Target');
    expect(d.shape).toEqual({ rangeFeet: 60 });
    expect(d.save).toBe('reflex');
    expect(d.dc).toBe(30);
    expect(d.sustain).toMatchObject({ expiry: null, dismissible: true, allyDesignation: { max: 5 } });
    expect(d.degrees.success.none).toBe(true);
    expect(d.degrees.failure.effects[0]).toMatchObject({ kind: 'grantEffect', name: "Effect: Venator's Mark" });
    expect(describeNpcAbility(d)).toContain('sustainable');
  });

  it('a changed verifiedText disables the entry (back to the grammar)', () => {
    const entry = find('Irnakurse', 'Soul Scream');
    const item = withName(entry);
    item.system = { ...item.system, description: { value: item.system.description.value.replace('up to 6 rounds', 'up to 7 rounds') } };
    expect(parseSaveAbility(item)?.family).not.toBe('sustained');
    expect(findSustainedAbility(item, 'unrelated', 'will')).toBeNull();
  });

  it('callers cannot mutate the table, and a near-miss stays reportOnly', () => {
    const item = withName(find('Irnakurse', 'Soul Scream'));
    const d = parseSaveAbility(item);
    d.escalation.max = 99;
    d.degrees.failure.conditions.push({ slug: 'blinded' });
    expect(parseSaveAbility(item).escalation.max).toBe(4);
    expect(SUSTAINED_ABILITIES.find((e) => e.name === 'Soul Scream').descriptor.escalation.max).toBe(4);
    const renamed = { ...item, name: 'Soul Scream (Greater)' };
    expect(parseSaveAbility(renamed)?.family).not.toBe('sustained');
  });
});
