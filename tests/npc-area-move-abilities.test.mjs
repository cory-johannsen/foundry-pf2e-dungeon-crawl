// tests/npc-area-move-abilities.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeAll } from 'vitest';
import {
  AREA_MOVE_ABILITIES,
  findAreaMoveAbility,
  areaMoveAuditRows,
} from '../scripts/npc-area-move-abilities.mjs';
import { parseSaveAbility, describeNpcAbility, renderNpcAbilityPlain } from '../scripts/npc-ability-parse.mjs';
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #1909: a missing pf2e data directory skips; a present one at the wrong version fails.
const data = checkPf2eDataDir();

// #1104: the reviewed table of area forced-movement / zone-plus-save abilities
// (Hurricane Blast x2, Solidify Mist). Each entry is checked against the real
// compendium text in the committed slice: a changed text fails here and, at
// runtime, disables the entry.
const { entries } = JSON.parse(
  readFileSync(new URL('./fixtures/npc-save-ability-slice.json', import.meta.url), 'utf8'),
);
const row = (actor, name) => entries.find((e) => e.actor === actor && e.name === name);
const withName = (entry) => ({ ...entry.item, name: entry.name });
const parseRow = (actor, name) => parseSaveAbility(withName(row(actor, name)));
const plain = (entry) => renderNpcAbilityPlain(entry.item.system.description.value);

const ROWS = [
  ['Jaathoom', 'Hurricane Blast'],
  ['Djinni', 'Hurricane Blast'],
  ['Mist Stalker', 'Solidify Mist'],
];
// #1611: the four Rune Dragon Entangling Rune rows (DC 34 adult, 41 ancient).
const RUNE_ROWS = [
  ['Rune Dragon (Adult)', 34],
  ['Rune Dragon (Adult, Spellcaster)', 34],
  ['Rune Dragon (Ancient)', 41],
  ['Rune Dragon (Ancient, Spellcaster)', 41],
];

describe('AREA_MOVE_ABILITIES (#1104)', () => {
  it('is frozen and has one entry per reviewed creature ability', () => {
    expect(Object.isFrozen(AREA_MOVE_ABILITIES)).toBe(true);
    expect(AREA_MOVE_ABILITIES).toHaveLength(4);
  });

  it('every reviewed row parses to an automatic areaMove descriptor with no report reasons', () => {
    for (const [actor, name] of ROWS) {
      const d = parseRow(actor, name);
      expect(d?.mode, `${actor}: ${name}`).toBe('auto');
      expect(d.family, `${actor}: ${name}`).toBe('areaMove');
      expect(d.reportReasons).toEqual([]);
    }
  });

  it('Hurricane Blast (Jaathoom): 20 ft turbulent skies aura, air-trait creatures excluded, allies included, no rider', () => {
    const d = parseRow('Jaathoom', 'Hurricane Blast');
    expect(d).toMatchObject({ save: 'fortitude', dc: 21, cost: 1, affectsAllies: true });
    expect(d.shape).toEqual({ areaType: 'emanation', distanceFeet: 20 });
    expect(d.frequency).toMatchObject({ max: 1, per: 'round' });
    expect(d.areaMove).toMatchObject({
      kind: 'hurricaneBlast',
      choice: ['push', 'orbit-cw', 'orbit-ccw'],
      feet: 20,
      targeting: { excludeTraits: ['air'], includeAllies: true },
    });
    expect(d.degrees.success.none).toBe(true);
    expect(d.degrees.criticalSuccess.none).toBe(true);
    expect(d.degrees.failure.effects).toEqual([{ kind: 'forcedMove', op: 'areaChoice', feet: 20 }]);
    expect(d.degrees.criticalFailure.effects).toEqual([{ kind: 'forcedMove', op: 'areaChoice', feet: 20 }]);
    expect(d.degrees.criticalFailure.conditions).toEqual([]);
  });

  it('Hurricane Blast (Djinni): the same, plus Prone on a critical failure', () => {
    const d = parseRow('Djinni', 'Hurricane Blast');
    expect(d).toMatchObject({ save: 'fortitude', dc: 21, cost: 1 });
    expect(d.shape).toEqual({ areaType: 'emanation', distanceFeet: 20 });
    expect(d.degrees.failure.conditions).toEqual([]);
    expect(d.degrees.criticalFailure.conditions).toEqual([{ slug: 'prone', value: null, durationSeconds: null }]);
    expect(d.degrees.criticalFailure.effects).toEqual([{ kind: 'forcedMove', op: 'areaChoice', feet: 20 }]);
    expect(d.areaMove.targeting.excludeTraits).toEqual(['air']);
  });

  it('Solidify Mist: 15 ft mist cloud, difficult terrain until the source\'s next turn, a Medium-or-smaller creature saves Reflex DC 20 or is Immobilized', () => {
    const d = parseRow('Mist Stalker', 'Solidify Mist');
    expect(d).toMatchObject({ save: 'reflex', dc: 20, cost: 1 });
    expect(d.shape).toEqual({ areaType: 'emanation', distanceFeet: 15 });
    expect(d.areaMove.kind).toBe('solidifyMist');
    expect(d.areaMove.zone).toEqual({
      shape: 'emanation',
      distanceFeet: 15,
      terrain: { kind: 'rubble', appliesToModes: ['land', 'fly', 'swim', 'burrow', 'climb'] },
      durationUntil: 'sourceNextTurnStart',
      followsSource: true,
    });
    expect(d.areaMove.singleTargetSave).toEqual({
      save: 'reflex',
      maxSize: 'medium',
      target: 'executorPicks',
      immobilized: { endsWhen: ['leavesZone', 'escape'], escapeDC: 'saveDC' },
    });
    expect(d.degrees.success.none).toBe(true);
    expect(d.degrees.failure.conditions).toEqual([{ slug: 'immobilized', value: null, durationSeconds: null }]);
    expect(d.degrees.criticalFailure.conditions).toEqual([{ slug: 'immobilized', value: null, durationSeconds: null }]);
  });

  it('Entangling Rune (#1611): all four Rune Dragon rows are auto areaMove with their own DC and a 10 ft burst within 60 ft', () => {
    for (const [actor, dc] of RUNE_ROWS) {
      const d = parseRow(actor, 'Entangling Rune');
      expect(d?.mode, actor).toBe('auto');
      expect(d.family, actor).toBe('areaMove');
      expect(d.reportReasons).toEqual([]);
      expect(d).toMatchObject({ save: 'reflex', dc, cost: 1 });
      expect(d.shape).toEqual({ areaType: 'burst', distanceFeet: 10, rangeFeet: 60 });
      expect(d.areaMove.kind).toBe('entanglingRune');
      expect(d.areaMove.zone).toEqual({ shape: 'burst', distanceFeet: 10, durationSeconds: 60, persistsWithoutSource: true });
      expect(d.degrees.success.none).toBe(true);
      expect(d.degrees.criticalSuccess.none).toBe(true);
      expect(d.degrees.failure.conditions).toEqual([{ slug: 'immobilized', value: null, durationSeconds: 60 }]);
      expect(d.degrees.criticalFailure.conditions).toEqual([{ slug: 'immobilized', value: null, durationSeconds: 60 }]);
      expect(describeNpcAbility(d)).toMatch(/rune/i);
    }
  });

  it('a drifted Entangling Rune text disables the entry', () => {
    const entry = row('Rune Dragon (Adult)', 'Entangling Rune');
    const drifted = { ...withName(entry), system: { ...entry.item.system, description: { value: entry.item.system.description.value.replace('only a single creature', 'two creatures').replace('trap only a single creature at a time', 'trap two creatures at a time') } } };
    expect(parseSaveAbility(drifted)?.mode).not.toBe('auto');
  });

  it('each entry still matches its real fixture text (a drifted text fails here and disables the entry at runtime)', () => {
    for (const [actor, name] of ROWS) {
      const entry = row(actor, name);
      const save = parseRow(actor, name).save;
      expect(findAreaMoveAbility(withName(entry), plain(entry), save), `${actor}: ${name}`).not.toBeNull();
    }
  });

  it('a drifted verifiedText disables the entry: the ability is not offered at all', () => {
    const entry = row('Jaathoom', 'Hurricane Blast');
    const drifted = {
      ...withName(entry),
      system: {
        ...entry.item.system,
        description: { value: entry.item.system.description.value.replace('20 feet directly away', '30 feet directly away') },
      },
    };
    expect(findAreaMoveAbility(drifted, renderNpcAbilityPlain(drifted.system.description.value), 'fortitude')).toBeNull();
    expect(parseSaveAbility(drifted)).toBeNull();
  });

  it('a near-miss (same name, different save or text) is never taken for a reviewed entry', () => {
    const entry = row('Jaathoom', 'Hurricane Blast');
    expect(findAreaMoveAbility(withName(entry), plain(entry), 'will')).toBeNull();
    expect(findAreaMoveAbility({ name: 'Hurricane Blast' }, 'An unrelated gust.', 'fortitude')).toBeNull();
    expect(findAreaMoveAbility({ name: 'Gust' }, plain(entry), 'fortitude')).toBeNull();
    expect(findAreaMoveAbility(null, plain(entry), 'fortitude')).toBeNull();
  });

  it('findAreaMoveAbility returns a fresh clone, never the table', () => {
    const entry = row('Djinni', 'Hurricane Blast');
    const a = findAreaMoveAbility(withName(entry), plain(entry), 'fortitude');
    a.areaMove.choice.push('mutated');
    const b = findAreaMoveAbility(withName(entry), plain(entry), 'fortitude');
    expect(b.areaMove.choice).toEqual(['push', 'orbit-cw', 'orbit-ccw']);
  });

  it('describes each ability for the reasoning model and the audit', () => {
    expect(describeNpcAbility(parseRow('Jaathoom', 'Hurricane Blast'))).toMatch(/fortitude DC 21/);
    expect(describeNpcAbility(parseRow('Jaathoom', 'Hurricane Blast'))).toMatch(/20 ft/);
    expect(describeNpcAbility(parseRow('Djinni', 'Hurricane Blast'))).toMatch(/prone/);
    expect(describeNpcAbility(parseRow('Mist Stalker', 'Solidify Mist'))).toMatch(/immobilized/);
  });

  it('audit rows name the creatures', () => {
    expect(areaMoveAuditRows().map((r) => `${r.creatures[0]}: ${r.name}`)).toEqual([
      'Jaathoom: Hurricane Blast',
      'Djinni: Hurricane Blast',
      'Mist Stalker: Solidify Mist',
      'Rune Dragon (Adult): Entangling Rune',
    ]);
    expect(areaMoveAuditRows()[3].creatures.sort()).toEqual(RUNE_ROWS.map(([a]) => a).sort());
  });
});

// Oracle: the aura radii the table records were discovered in the creatures'
// own aura items (the ability text names only "their turbulent skies aura").
const PACKS = data.packsDir;
describe.skipIf(data.missing)('aura radii match the installed pf2e packs (#1104)', () => {
  beforeAll(() => { requirePf2eDataDir(); });
  const auraRadius = (pack, file, auraName) => {
    const actor = JSON.parse(readFileSync(`${PACKS}/${pack}/${file}.json`, 'utf8'));
    const aura = actor.items.find((i) => i.name === auraName);
    return Number(/^<p>(\d+) feet/.exec(aura.system.description.value)[1]);
  };
  it('Jaathoom Turbulent Skies 20, Djinni Whirlwind 20, Mist Stalker Mist Cloud 15', () => {
    expect(auraRadius('pathfinder-monster-core', 'jaathoom', 'Turbulent Skies')).toBe(parseRow('Jaathoom', 'Hurricane Blast').shape.distanceFeet);
    expect(auraRadius('pathfinder-bestiary', 'djinni', 'Whirlwind')).toBe(parseRow('Djinni', 'Hurricane Blast').shape.distanceFeet);
    expect(auraRadius('pathfinder-monster-core-2', 'mist-stalker', 'Mist Cloud')).toBe(parseRow('Mist Stalker', 'Solidify Mist').shape.distanceFeet);
  });
});
