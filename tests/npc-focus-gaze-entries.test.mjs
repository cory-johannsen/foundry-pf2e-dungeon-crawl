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
