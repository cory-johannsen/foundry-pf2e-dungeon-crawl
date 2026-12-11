// tests/npc-aura-linked-abilities.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import {
  AURA_LINKED_ABILITIES,
  findAuraLinkedAbility,
  auraLinkedAuditRows,
} from '../scripts/npc-aura-linked-abilities.mjs';
import { parseSaveAbility, KNOWN_CONDITION_SLUGS, renderNpcAbilityPlain } from '../scripts/npc-ability-parse.mjs';

// #1097: the reviewed table of aura-linked save abilities. Each entry is
// checked against the real compendium text in the committed slice: a changed
// text fails here and, at runtime, disables the entry (reportOnly).
const { entries } = JSON.parse(
  readFileSync(new URL('./fixtures/npc-save-ability-slice.json', import.meta.url), 'utf8'),
);
const row = (actor, name) => entries.find((e) => e.actor === actor && e.name === name);
const withName = (entry) => ({ ...entry.item, name: entry.name });
const parseRow = (actor, name) => parseSaveAbility(withName(row(actor, name)));
const plain = (entry) => renderNpcAbilityPlain(entry.item.system.description.value);

const NAMED = [
  ['Medusa', 'Focus Gaze'],
  ['Evangelist', 'Focus Gaze'],
  ['Thanadaemon', 'Focus Gaze'],
  ['Giylea', 'Focus Gaze'],
  ['Dryad Queen', 'Focus Beauty'],
  ['Naiad Queen', 'Focus Beauty'],
  ['Lampad Queen', 'Focus Beauty'],
  ['Hesperid Queen', 'Focus Beauty'],
];
const DEGREES = ['criticalSuccess', 'success', 'failure', 'criticalFailure'];

describe('AURA_LINKED_ABILITIES (#1097)', () => {
  it('every named row parses to an automatic aura-linked descriptor', () => {
    for (const [actor, name] of NAMED) {
      const d = parseRow(actor, name);
      expect(d?.mode, `${actor}: ${name}`).toBe('auto');
      expect(d.family, `${actor}: ${name}`).toBe('auraLinked');
      expect(d.reportReasons).toEqual([]);
    }
  });

  it('the save, DC, cost and traits still come from the item itself', () => {
    expect(parseRow('Medusa', 'Focus Gaze')).toMatchObject({ save: 'fortitude', dc: 25, cost: 1 });
    expect(parseRow('Giylea', 'Focus Gaze')).toMatchObject({ save: 'will', dc: 37 });
    expect(parseRow('Naiad Queen', 'Focus Beauty')).toMatchObject({ save: 'will', dc: 23 });
    expect(parseRow('Dryad Queen', 'Focus Beauty').dc).toBe(30);
    expect(parseRow('Lampad Queen', 'Focus Beauty').dc).toBe(33);
    expect(parseRow('Medusa', 'Focus Gaze').traits).toContain('incapacitation');
  });

  it('the queens, whose text states no numeric range, are offered within their 30 ft aura', () => {
    for (const actor of ['Dryad Queen', 'Naiad Queen', 'Lampad Queen', 'Hesperid Queen']) {
      expect(parseRow(actor, 'Focus Beauty').shape, actor).toEqual({ rangeFeet: 30 });
    }
  });

  it('prior state: conditions for the gazes, the nymph\'s beauty aura for the queens', () => {
    expect(parseRow('Medusa', 'Focus Gaze').priorState).toEqual({ kind: 'condition', slug: 'slowed' });
    expect(parseRow('Evangelist', 'Focus Gaze').priorState).toEqual({ kind: 'condition', slug: 'frightened' });
    expect(parseRow('Thanadaemon', 'Focus Gaze').priorState).toEqual({ kind: 'condition', slug: 'frightened' });
    expect(parseRow('Giylea', 'Focus Gaze').priorState ?? null).toBeNull();
    for (const actor of ['Dryad Queen', 'Naiad Queen', 'Lampad Queen', 'Hesperid Queen']) {
      expect(parseRow(actor, 'Focus Beauty').priorState, actor).toEqual({ kind: 'auraEffect', auraSlug: 'nymphs-beauty' });
    }
  });

  it('Medusa: Slowed 1 normally, Petrified permanently when already slowed', () => {
    const d = parseRow('Medusa', 'Focus Gaze');
    expect(d.degrees.failure.conditions).toEqual([{ slug: 'slowed', value: 1, durationSeconds: 60 }]);
    expect(d.greater.failure.conditions).toEqual([{ slug: 'petrified', value: null, durationSeconds: null }]);
    expect(d.degrees.success.none).toBe(true);
    expect(d.immuneUntil).toBe('untilSourceNextTurn');
  });

  it('Evangelist: Frightened 2 (3 on a critical failure); already frightened adds a concealment note', () => {
    const d = parseRow('Evangelist', 'Focus Gaze');
    expect(d.degrees.failure.conditions).toEqual([{ slug: 'frightened', value: 2, durationSeconds: null }]);
    expect(d.degrees.criticalFailure.conditions).toEqual([{ slug: 'frightened', value: 3, durationSeconds: null }]);
    expect(d.greater.failure.gmNote).toMatch(/concealed from this creature while it remains frightened/i);
    expect(d.greater.failure.conditions).toEqual(d.degrees.failure.conditions);
    expect(d.greater.criticalFailure.conditions).toEqual(d.degrees.criticalFailure.conditions);
  });

  it('Thanadaemon: Frightened 2; already frightened becomes Fleeing for 1d4 rounds with the incapacitation trait', () => {
    const d = parseRow('Thanadaemon', 'Focus Gaze');
    expect(d.degrees.failure.conditions).toEqual([{ slug: 'frightened', value: 2, durationSeconds: null }]);
    expect(d.greater.failure.conditions).toEqual([{ slug: 'fleeing', value: null, durationSeconds: { dice: '1d4', unit: 'rounds' } }]);
    expect(d.greater.saveTraits).toEqual(['incapacitation']);
  });

  it('Giylea: no normal condition, counteracts a disguise, immune until the giylea\'s next turn', () => {
    const d = parseRow('Giylea', 'Focus Gaze');
    expect(d.counteract).toEqual({ rank: 8, modifier: 29, targets: 'disguise' });
    expect(d.immuneUntil).toBe('untilSourceNextTurn');
    for (const key of DEGREES) expect(d.degrees[key].conditions).toEqual([]);
    expect(d.greater ?? null).toBeNull();
  });

  it('queens: once per turn per target, the aura on a normal failure, and each one\'s greater effect', () => {
    for (const actor of ['Dryad Queen', 'Naiad Queen', 'Lampad Queen', 'Hesperid Queen']) {
      const d = parseRow(actor, 'Focus Beauty');
      expect(d.oncePerTurnPerTarget, actor).toBe(true);
      expect(d.degrees.failure.effects.map((e) => e.kind), actor).toContain('auraMarker');
      expect(d.degrees.success.none, actor).toBe(true);
    }
    const dryad = parseRow('Dryad Queen', 'Focus Beauty');
    expect(dryad.degrees.failure.conditions).toEqual([{ slug: 'immobilized', value: null, durationSeconds: 60 }]);
    expect(dryad.greater.failure.effects.map((e) => e.kind)).toContain('hostileActionBlock');
    const naiad = parseRow('Naiad Queen', 'Focus Beauty');
    expect(naiad.greater.failure.conditions.map((c) => c.slug)).toContain('blinded');
    expect(naiad.greater.failure.effects.map((e) => e.kind)).toContain('untilVisionRestored');
    expect(naiad.dismissible).toBe(true);
    for (const actor of ['Lampad Queen', 'Hesperid Queen']) {
      expect(parseRow(actor, 'Focus Beauty').dismissible ?? false, actor).toBe(false);
    }
  });

  // #1214: the Lampad and Hesperid greater failures are modeled, not GM notes.
  it('Lampad greater failure: Confused 60 s, the aura marker and the intensified-confusion marker; the normal failure gets no new marker', () => {
    const d = parseRow('Lampad Queen', 'Focus Beauty');
    expect(d.greater.failure.conditions).toEqual([{ slug: 'confused', value: null, durationSeconds: 60 }]);
    expect(d.greater.failure.effects).toEqual([
      { kind: 'auraMarker', auraSlug: 'nymphs-beauty', durationSeconds: 60 },
      expect.objectContaining({ kind: 'noteMarker', name: 'Confusion intensified: no flat check to recover when damaged', durationSeconds: 60 }),
    ]);
    expect(d.greater.failure.gmNote).toBeUndefined();
    // the normal outcome is unchanged: confused, the aura marker, its "never harm her" note
    expect(d.degrees.failure.conditions).toEqual([{ slug: 'confused', value: null, durationSeconds: 60 }]);
    expect(d.degrees.failure.effects.map((e) => e.kind)).toEqual(['auraMarker']);
    expect(d.degrees.failure.gmNote).toMatch(/never include harming her/);
  });

  it('Hesperid greater failure: Stunned 6 s, Fleeing 3600 s, the aura marker and a 3600 s memory marker flagged notifyOnExpiry; the normal failure is unchanged', () => {
    const d = parseRow('Hesperid Queen', 'Focus Beauty');
    expect(d.greater.failure.conditions).toEqual([
      { slug: 'stunned', value: null, durationSeconds: 6 },
      { slug: 'fleeing', value: null, durationSeconds: 3600 },
    ]);
    expect(d.greater.failure.effects).toEqual([
      { kind: 'auraMarker', auraSlug: 'nymphs-beauty', durationSeconds: 6 },
      { kind: 'memoryLoss', scope: 'targetMemory', durationSeconds: 3600, notifyOnExpiry: true },
    ]);
    expect(d.greater.failure.gmNote).toBeUndefined();
    expect(d.degrees.failure.conditions).toEqual([{ slug: 'stunned', value: null, durationSeconds: 6 }]);
    expect(d.degrees.failure.effects.map((e) => e.kind)).toEqual(['auraMarker']);
    expect(d.degrees.failure.gmNote).toBeUndefined();
  });

  it('a target not already affected by the aura gets only the normal outcome (greater is gated by the prior state)', () => {
    for (const actor of ['Lampad Queen', 'Hesperid Queen']) {
      const d = parseRow(actor, 'Focus Beauty');
      expect(d.priorState, actor).toEqual({ kind: 'auraEffect', auraSlug: 'nymphs-beauty' });
      expect(d.degrees.failure.effects.map((e) => e.kind), actor).not.toContain('noteMarker');
      expect(d.degrees.failure.effects.map((e) => e.kind), actor).not.toContain('memoryLoss');
      expect(d.degrees.failure.conditions.map((c) => c.slug), actor).not.toContain('fleeing');
    }
  });

  it('every block is complete: four degrees of known conditions', () => {
    for (const entry of AURA_LINKED_ABILITIES) {
      expect(entry.verifiedText.length, entry.name).toBeGreaterThan(0);
      for (const key of DEGREES) {
        const block = entry.descriptor.degrees[key];
        expect(block, `${entry.name} ${key}`).toBeTruthy();
        for (const c of block.conditions) expect(KNOWN_CONDITION_SLUGS).toContain(c.slug);
      }
      for (const block of Object.values(entry.descriptor.greater ?? {})) {
        if (typeof block !== 'object' || !block.conditions) continue;
        for (const c of block.conditions) expect(KNOWN_CONDITION_SLUGS).toContain(c.slug);
      }
    }
  });

  it('every entry matches its real fixture item and carries a reviewer comment-backed verifiedText', () => {
    for (const [actor, name] of NAMED) {
      const entry = row(actor, name);
      const found = findAuraLinkedAbility({ name }, plain(entry), parseRow(actor, name).save);
      expect(found, `${actor}: ${name}`).toBeTruthy();
    }
  });

  it('a changed verifiedText string disables the entry: the ability falls back to its old classification', () => {
    const medusa = row('Medusa', 'Focus Gaze');
    const drifted = {
      ...withName(medusa),
      system: { ...medusa.item.system, description: { value: medusa.item.system.description.value.replace('permanently', 'for a year') } },
    };
    const d = parseSaveAbility(drifted);
    expect(d?.mode).toBe('reportOnly');
    expect(d.family).not.toBe('auraLinked');
    // The queens are not offered at all without their entry.
    const queen = row('Dryad Queen', 'Focus Beauty');
    const driftedQueen = { ...withName(queen), system: { ...queen.item.system, description: { value: queen.item.system.description.value.replace('1 hour', '1 day') } } };
    expect(parseSaveAbility(driftedQueen)).toBeNull();
  });

  it('a near-miss with the same name but a different text stays as it was (reportOnly), and other Focus Gaze rows are untouched', () => {
    const near = { type: 'action', name: 'Focus Gaze', system: { actionType: { value: 'action' }, actions: { value: 1 }, traits: { value: [] }, frequency: null, description: { value: '<p>The foo stares at a creature within 30 feet. It must attempt a @Check[will|dc:20] save.</p>' } } };
    const d = parseSaveAbility(near);
    expect(d?.family ?? null).not.toBe('auraLinked');
    expect(parseSaveAbility({ ...row('Shemhazian', 'Focused Gaze').item, name: 'Focused Gaze' }).mode).toBe('reportOnly');
  });

  it('callers cannot mutate the table', () => {
    const medusa = row('Medusa', 'Focus Gaze');
    const found = findAuraLinkedAbility({ name: 'Focus Gaze' }, plain(medusa), 'fortitude');
    found.degrees.failure.conditions.push({ slug: 'blinded' });
    found.greater.failure.conditions.length = 0;
    const again = findAuraLinkedAbility({ name: 'Focus Gaze' }, plain(medusa), 'fortitude');
    expect(again.degrees.failure.conditions).toHaveLength(1);
    expect(again.greater.failure.conditions).toHaveLength(1);
    expect(Object.isFrozen(AURA_LINKED_ABILITIES)).toBe(true);
  });

  it('auraLinkedAuditRows lists each creature and its gmNoted pieces', () => {
    const rows = auraLinkedAuditRows();
    expect(rows.map((r) => r.name).sort()).toEqual(['Consume Death', 'Consume Death', 'Focus Beauty', 'Focus Beauty', 'Focus Beauty', 'Focus Beauty', 'Focus Gaze', 'Focus Gaze', 'Focus Gaze', 'Focus Gaze', 'Focus Gaze', 'Focus Gaze', 'Focus Gaze', 'Focus Gaze', 'Focus Gaze', 'Focus Gaze', 'Focus Gaze', 'Focus Gaze', 'Focused Gaze', 'Focused Gaze', 'Focused Gaze', 'Focused Gaze', 'Petrifying Gaze']);
    const hesperid = rows.find((r) => r.creatures.includes('Hesperid Queen'));
    expect(hesperid.gmNotes).toEqual([]);
    const lampad = rows.find((r) => r.creatures.includes('Lampad Queen'));
    expect(lampad.gmNotes).toEqual(["Lampad queen: while confused by this effect its confused actions never include harming her (apply by hand)."]);
    expect(rows.find((r) => r.creatures.includes('Medusa')).gmNotes).toHaveLength(1);
    expect(rows.find((r) => r.creatures.includes('Thanadaemon')).gmNotes).toEqual([]);
  });
});

// #1773: the audit rows say which entries are sibling-save ones.
describe('auraLinkedAuditRows siblingSave (#1773)', () => {
  const SIBLINGS = ['Anguished Flame', 'Augur', 'Bandersnatch', 'Bythos', 'Eremite', 'Interlocutor', 'Mothman', 'Nabasu', 'Ostiarius', 'Sacristan', 'Vrolikai', 'Ziberae']; // #1784: plus the Consume Death creatures; #1795: the Anguished Flame
  it('every row names its creatures explicitly and flags siblingSave', () => {
    const rows = auraLinkedAuditRows();
    for (const r of rows) {
      expect(Array.isArray(r.creatures) && r.creatures.length > 0 && r.creatures.every(Boolean), r.name).toBe(true);
      expect(typeof r.siblingSave, r.name).toBe('boolean');
    }
    expect(rows.filter((r) => r.siblingSave).flatMap((r) => r.creatures).sort()).toEqual(SIBLINGS);
    expect(rows.filter((r) => !r.siblingSave).flatMap((r) => r.creatures).some((c) => SIBLINGS.includes(c))).toBe(false);
  });
  it('only Ostiarius among the sibling rows has a gmNote', () => {
    const noted = auraLinkedAuditRows().filter((r) => r.siblingSave && r.gmNotes.length).flatMap((r) => r.creatures);
    expect(noted).toEqual(['Ostiarius', 'Nabasu']); // #1784: the Nabasu's Starvation Vulnerability note
  });
});

// #1607: Petrifying Gaze (Basilisk and the five Dracolisks), one entry.
describe('Petrifying Gaze (#1607)', () => {
  const GAZERS = ['Basilisk', 'Black Dracolisk', 'Blue Dracolisk', 'Green Dracolisk', 'Red Dracolisk', 'White Dracolisk'];
  const gaze = (actor) => parseRow(actor, 'Petrifying Gaze');

  it('all six creatures resolve to one automatic aura-linked descriptor', () => {
    for (const actor of GAZERS) {
      const d = gaze(actor);
      expect(d?.mode, actor).toBe('auto');
      expect(d.family, actor).toBe('auraLinked');
      expect(d.reportReasons, actor).toEqual([]);
    }
    expect(gaze('Basilisk')).toMatchObject({ save: 'fortitude', dc: 22, cost: 2 });
    expect(gaze('Red Dracolisk')).toMatchObject({ save: 'fortitude', dc: 28, cost: 2 });
  });

  it('the save keeps the inflicts options and the incapacitation trait from the item', () => {
    const d = gaze('Basilisk');
    expect(d.rollOptions).toEqual(['inflicts:slowed', 'inflicts:petrified']);
    expect(d.traits).toContain('incapacitation');
  });

  it('a failure applies a tagged Slowed 1 for a minute; a critical failure is a failure', () => {
    const d = gaze('Basilisk');
    const slowed = { slug: 'slowed', value: 1, durationSeconds: 60, sourceFamily: 'petrifyingGaze' };
    expect(d.degrees.failure.conditions).toEqual([slowed]);
    expect(d.degrees.criticalFailure.conditions).toEqual([slowed]);
    expect(d.degrees.success.none).toBe(true);
    expect(d.degrees.criticalSuccess.none).toBe(true);
  });

  it('only a Slowed tagged petrifyingGaze is the prior state; the greater failure petrifies with a blood note', () => {
    const d = gaze('Black Dracolisk');
    expect(d.priorState).toEqual({ kind: 'condition', slug: 'slowed', taggedBy: 'petrifyingGaze' });
    expect(d.greater.failure.conditions).toEqual([{ slug: 'petrified', value: null, durationSeconds: null }]);
    expect(d.greater.failure.gmNote).toMatch(/permanently petrified/);
    expect(d.greater.failure.gmNote).toMatch(/1 hour old/);
    expect(d.immuneUntil ?? null).toBeNull();
    expect(d.oncePerTurnPerTarget ?? false).toBe(false);
  });

  it('carries the sight requirement and no untagged-Slowed note (#1646)', () => {
    const d = gaze('Basilisk');
    expect(d.targetFilter).toEqual({ requiresSight: true });
    expect(d.untaggedPriorNote).toBeUndefined();
  });

  it('a changed text disables the entry', () => {
    const entry = row('Basilisk', 'Petrifying Gaze');
    const html = entry.item.system.description.value.replace('it becomes', 'it is');
    const found = findAuraLinkedAbility({ name: 'Petrifying Gaze' }, renderNpcAbilityPlain(html), 'fortitude');
    expect(found).toBeNull();
  });

  it('auraLinkedAuditRows names the six creatures for it', () => {
    const r = auraLinkedAuditRows().find((x) => x.name === 'Petrifying Gaze');
    expect([...r.creatures].sort()).toEqual([...GAZERS].sort());
    expect(r.gmNotes).toHaveLength(1);
  });
});

