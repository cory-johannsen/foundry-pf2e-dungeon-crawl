// #1773: the eight sibling-save Focus Gaze / Focused Gaze entries, checked against
// the real pf2e gaze item and the creature's own sibling aura item (fixture).
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { AURA_LINKED_ABILITIES } from '../scripts/npc-aura-linked-abilities.mjs';
import { parseSaveAbility, KNOWN_CONDITION_SLUGS, renderNpcAbilityPlain } from '../scripts/npc-ability-parse.mjs';

const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/npc-focus-gaze-sibling-items.json', import.meta.url), 'utf8'));
const rowOf = (creature) => FIXTURE.find((r) => r.creature === creature);
const DEGREES = ['criticalSuccess', 'success', 'failure', 'criticalFailure'];

/** The creature's gaze item parsed with (or without) its real sibling aura. */
export function parseGaze(creature, { withSibling = true } = {}) {
  const row = rowOf(creature);
  const item = structuredClone(row.gaze);
  return parseSaveAbility(item, { siblings: withSibling ? [structuredClone(row.sibling)] : [] });
}
const drifted = (creature) => {
  const item = structuredClone(rowOf(creature).gaze);
  item.system.description.value = item.system.description.value.replace('save against', 'save XXdrift');
  return item;
};
const cond = (slug, value = null, durationSeconds = null) => ({ slug, value, durationSeconds });
const conds = (block) => block.conditions.map((c) => ({ slug: c.slug, value: c.value, durationSeconds: c.durationSeconds }));
const plainOf = (creature) => renderNpcAbilityPlain(rowOf(creature).gaze.system.description.value);

describe('Focus Gaze entries: no-prior-state creatures (#1773)', () => {
  it.each([
    ['Augur', 17, 30, [cond('frightened', 1)], [cond('frightened', 2)]],
    ['Bandersnatch', 35, 20, [cond('confused', null, 6)], [cond('confused', null, 6)]],
    ['Bythos', 34, 30, [cond('confused', null, 6)], [cond('confused', null, { dice: '1d4', unit: 'rounds' })]],
  ])('%s parses auto with the sibling DC %i and range %i', (creature, dc, range, failure, critFailure) => {
    const d = parseGaze(creature);
    expect(d).toMatchObject({ family: 'auraLinked', mode: 'auto', save: 'will', dc, shape: { rangeFeet: range } });
    expect(d.reportReasons).toEqual([]);
    expect(conds(d.degrees.failure)).toEqual(failure);
    expect(conds(d.degrees.criticalFailure)).toEqual(critFailure);
    expect(d.degrees.success.none).toBe(true);
    expect(d.degrees.criticalSuccess.none).toBe(true);
    expect(d.priorState ?? null).toBeNull();
    expect(d.greater ?? null).toBeNull();
  });

  it('Augur and Bandersnatch are immune until the source next turn; Bythos is once per turn per target with no immunity', () => {
    expect(parseGaze('Augur').immuneUntil).toBe('untilSourceNextTurn');
    expect(parseGaze('Bandersnatch').immuneUntil).toBe('untilSourceNextTurn');
    const bythos = parseGaze('Bythos');
    expect(bythos.oncePerTurnPerTarget).toBe(true);
    expect(bythos.immuneUntil ?? null).toBeNull();
    expect(bythos.immuneSeconds ?? null).toBeNull();
  });

  it('the visual gazes need a seeing target; Bythos (concentrate only) does not', () => {
    expect(parseGaze('Augur').targetFilter).toEqual({ requiresSight: true });
    expect(parseGaze('Bandersnatch').targetFilter).toEqual({ requiresSight: true });
    expect(parseGaze('Bythos').targetFilter ?? null).toBeNull();
  });

  it.each(['Augur', 'Bandersnatch', 'Bythos'])('%s is not offered without its sibling aura', (creature) => {
    expect(parseGaze(creature, { withSibling: false })).toBeNull();
  });

  it.each(['Augur', 'Bandersnatch', 'Bythos'])('%s: a one-word drift in the text disables the entry only', (creature) => {
    const d = parseSaveAbility(drifted(creature), { siblings: [structuredClone(rowOf(creature).sibling)] });
    expect(d?.family ?? null).not.toBe('auraLinked');
  });

  it('each entry\'s verified text is absent from the other creature\'s real text', () => {
    const entryFor = (creature) => AURA_LINKED_ABILITIES.find((e) => e.siblingSave === true && e.creatures?.includes(creature));
    for (const creature of ['Augur', 'Bandersnatch']) {
      const other = creature === 'Augur' ? 'Bandersnatch' : 'Augur';
      const entry = entryFor(creature);
      expect(entry, creature).toBeTruthy();
      expect(entry.verifiedText.every((t) => plainOf(creature).includes(t)), creature).toBe(true);
      expect(entry.verifiedText.every((t) => plainOf(other).includes(t)), `${creature} vs ${other}`).toBe(false);
    }
  });

  it('every new entry names only known conditions in all four degrees', () => {
    for (const entry of AURA_LINKED_ABILITIES.filter((e) => e.siblingSave === true)) {
      for (const key of DEGREES) {
        for (const c of entry.descriptor.degrees[key].conditions) expect(KNOWN_CONDITION_SLUGS).toContain(c.slug);
      }
      for (const block of Object.values(entry.descriptor.greater ?? {})) {
        if (typeof block !== 'object' || !block.conditions) continue;
        for (const c of block.conditions) expect(KNOWN_CONDITION_SLUGS).toContain(c.slug);
      }
    }
  });
});

describe('Focus Gaze entries: prior-state creatures (#1773)', () => {
  const OSTIARIUS_NOTE = "Fascinated by the ostiarius and can't use hostile actions for 1 round; it ends early if the ostiarius takes a hostile action against the creature or its allies (not tracked by the module)";
  // creature, DC, prior state, [failure, criticalFailure], [greater failure, greater critical failure]
  const CASES = [
    ['Mothman', 25, 'frightened', [[cond('frightened', 1)], [cond('frightened', 2)]], [[cond('frightened', 1), cond('stupefied', 1, 86400)], [cond('frightened', 2), cond('stupefied', 1, 86400)]]],
    ['Eremite', 40, 'paralyzed', [[cond('paralyzed', null, 6)], [cond('paralyzed', null, 6)]], [[cond('paralyzed', null, 6), cond('doomed', 1)], null]],
    ['Interlocutor', 29, 'stunned', [[cond('stunned', 1)], [cond('stunned', 1)]], [[cond('stunned', 1), cond('clumsy', 2, 60)], null]],
    ['Ostiarius', 21, 'sickened', [[cond('sickened', 1)], [cond('sickened', 1)]], [[cond('sickened', 1), cond('fascinated', null, 6)], null]],
    ['Sacristan', 27, 'stunned', [[cond('stunned', 1)], [cond('stunned', 1)]], [[cond('stunned', 1), cond('stupefied', 2, 60)], null]],
  ];

  it.each(CASES)('%s parses auto with the sibling DC %i and prior state %s', (creature, dc, prior, [fail, crit], [gFail, gCrit]) => {
    const d = parseGaze(creature);
    expect(d).toMatchObject({ family: 'auraLinked', mode: 'auto', save: 'will', dc, shape: { rangeFeet: 30 }, targetFilter: { requiresSight: true } });
    expect(d.reportReasons).toEqual([]);
    expect(d.priorState).toEqual({ kind: 'condition', slug: prior });
    expect(conds(d.degrees.failure)).toEqual(fail);
    expect(conds(d.degrees.criticalFailure)).toEqual(crit);
    expect(d.degrees.success.none).toBe(true);
    expect(d.degrees.criticalSuccess.none).toBe(true);
    expect(conds(d.greater.failure)).toEqual(gFail);
    if (gCrit) expect(conds(d.greater.criticalFailure)).toEqual(gCrit);
    else expect(d.greater.criticalFailure).toBeUndefined();
  });

  it('Mothman is immune for 1 minute; Ostiarius for 1 hour (success or failure); the other three until the source next turn', () => {
    const mothman = parseGaze('Mothman');
    expect(mothman.immuneSeconds).toBe(60);
    expect(mothman.immuneUntil ?? null).toBeNull();
    const ostiarius = parseGaze('Ostiarius');
    expect(ostiarius.immuneSeconds).toBe(3600);
    expect(ostiarius.immuneUntil ?? null).toBeNull();
    for (const creature of ['Eremite', 'Interlocutor', 'Sacristan']) {
      expect(parseGaze(creature).immuneUntil, creature).toBe('untilSourceNextTurn');
      expect(parseGaze(creature).immuneSeconds ?? null, creature).toBeNull();
    }
  });

  it('Ostiarius\'s greater failure blocks hostile actions for 1 round and tells the GM the rest', () => {
    const block = parseGaze('Ostiarius').greater.failure;
    expect(block.effects).toEqual([{ kind: 'hostileActionBlock', durationSeconds: 6 }]);
    expect(block.gmNote).toBe(OSTIARIUS_NOTE);
  });

  it('only Ostiarius carries a gmNote among the five', () => {
    for (const [creature] of CASES) {
      const d = parseGaze(creature);
      const notes = [...Object.values(d.degrees), ...Object.values(d.greater)].map((b) => b.gmNote).filter(Boolean);
      expect(notes.length, creature).toBe(creature === 'Ostiarius' ? 1 : 0);
    }
  });

  it('the greater effect applies only on a prior state: priorState is a plain condition lookup for each', () => {
    for (const [creature, , prior] of CASES) {
      expect(parseGaze(creature).priorState, creature).toEqual({ kind: 'condition', slug: prior });
    }
  });

  it.each(CASES.map((c) => c[0]))('%s is not offered without its sibling aura', (creature) => {
    expect(parseGaze(creature, { withSibling: false })).toBeNull();
  });

  it.each(CASES.map((c) => c[0]))('%s: a one-word drift in the text disables the entry only', (creature) => {
    const d = parseSaveAbility(drifted(creature), { siblings: [structuredClone(rowOf(creature).sibling)] });
    expect(d?.family ?? null).not.toBe('auraLinked');
  });

  it('Eremite, Interlocutor, Ostiarius and Sacristan share a name and save but each text picks only its own entry', () => {
    const shared = ['Eremite', 'Interlocutor', 'Ostiarius', 'Sacristan'];
    for (const creature of shared) {
      const matching = AURA_LINKED_ABILITIES.filter((e) => e.siblingSave === true && e.name === 'Focus Gaze' && e.verifiedText.every((t) => plainOf(creature).includes(t)));
      expect(matching.map((e) => e.creatures), creature).toEqual([[creature]]);
    }
  });

  it('each entry\'s sibling is the creature\'s own: swapping in another creature\'s aura gives its DC or none', () => {
    const item = structuredClone(rowOf('Sacristan').gaze);
    expect(parseSaveAbility(item, { siblings: [structuredClone(rowOf('Eremite').sibling)] })).toBeNull();
  });
});
