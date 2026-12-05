// tests/npc-ability-overrides.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { NPC_ABILITY_OVERRIDES, findNpcAbilityOverride } from '../scripts/npc-ability-overrides.mjs';
import { parseSaveAbility, KNOWN_CONDITION_SLUGS } from '../scripts/npc-ability-parse.mjs';

// #935: the reviewed override table. Each entry is checked against the real
// compendium text in the committed slice (pf2e source data): if a refreshed
// compendium changes an overridden ability's text, these tests fail and the
// entry is re-reviewed (at runtime the entry is simply ignored).
const { entries } = JSON.parse(
  readFileSync(new URL('./fixtures/npc-save-ability-slice.json', import.meta.url), 'utf8'),
);
const withName = (entry) => ({ ...entry.item, name: entry.name });
const DEGREES = ['criticalSuccess', 'success', 'failure', 'criticalFailure'];

describe('NPC_ABILITY_OVERRIDES (#935)', () => {
  it('every entry matches at least one real fixture item, whose text still reads as reviewed', () => {
    for (const override of NPC_ABILITY_OVERRIDES) {
      const matches = entries.filter((e) => e.name === override.name);
      expect(matches.length, override.name).toBeGreaterThan(0);
      for (const entry of matches) {
        const descriptor = parseSaveAbility(withName(entry));
        expect(descriptor?.family, `${entry.actor}: ${entry.name}`).toBe('override');
        expect(descriptor.save).toBe(override.save);
      }
    }
  });

  it('every entry is a complete outcome: four concrete degrees of known conditions', () => {
    for (const override of NPC_ABILITY_OVERRIDES) {
      expect(override.verifiedText.length, override.name).toBeGreaterThan(0);
      for (const key of DEGREES) {
        const degree = override.descriptor.degrees[key];
        expect(degree, `${override.name} ${key}`).toBeTruthy();
        // #1096: a degree may also carry custom outcome `effects` (Curse of Darkness).
        expect(Object.keys(degree).filter((k) => k !== 'effects' && k !== 'gmNote').sort()).toEqual(['conditions', 'immuneSeconds', 'none', 'penalties']);
        const effects = degree.conditions.length + degree.penalties.length + (degree.effects?.length ?? 0);
        expect(degree.none ? effects === 0 : effects > 0, `${override.name} ${key}`).toBe(true);
        for (const c of degree.conditions) expect(KNOWN_CONDITION_SLUGS).toContain(c.slug);
      }
    }
  });

  it('every entry overrides an ability the grammar leaves reportOnly (an override never replaces a working parse)', () => {
    for (const override of NPC_ABILITY_OVERRIDES) {
      for (const entry of entries.filter((e) => e.name === override.name)) {
        // Without its name the item can't match an override: the grammar alone.
        // #1096: null (not offered) counts too -- Curse of Darkness states no range, so only its override offers it.
        expect(['reportOnly', undefined], `${entry.actor}: ${entry.name}`).toContain(parseSaveAbility(entry.item)?.mode);
      }
    }
  });

  it('Unnatural Shriek: the compendium\'s "stupefed" typo, read as written otherwise', () => {
    const entry = entries.find((e) => e.actor === 'Argorth' && e.name === 'Unnatural Shriek');
    const d = parseSaveAbility(withName(entry));
    expect(d.mode).toBe('auto');
    expect(d.family).toBe('override');
    // Save, DC, traits and cost still come from the item's own enrichers.
    expect(d.save).toBe('will');
    expect(d.dc).toBe(30);
    expect(d.traits).toEqual(['auditory', 'emotion', 'fear', 'mental']);
    expect(d.shape).toEqual({ areaType: 'emanation', distanceFeet: 120 });
    expect(d.targetFilter).toEqual({ excludeTraits: ['aberration'], excludeNames: [], livingOnly: false });
    expect(d.immuneSeconds).toBe(86400);
    expect(d.degrees.failure.conditions).toEqual([
      { slug: 'stupefied', value: 1, durationSeconds: 60 },
      { slug: 'frightened', value: 2, durationSeconds: null },
    ]);
  });

  it('Bone-Chilling Screech: "Stunned 1 by fear", with its recharge from the item', () => {
    const entry = entries.find((e) => e.actor === 'Skaveling' && e.name === 'Bone-Chilling Screech');
    const d = parseSaveAbility(withName(entry));
    expect(d.mode).toBe('auto');
    expect(d.rechargeFormula).toBe('1d4');
    expect(d.shape).toEqual({ areaType: 'emanation', distanceFeet: 20 });
    expect(d.degrees.criticalSuccess.immuneSeconds).toBe(86400);
    expect(d.degrees.criticalFailure.conditions.map((c) => c.slug)).toEqual(['frightened', 'stunned']);
  });

  it('a changed text disables the entry at runtime: the grammar result applies instead', () => {
    const entry = entries.find((e) => e.actor === 'Argorth' && e.name === 'Unnatural Shriek');
    const edited = {
      ...withName(entry),
      system: {
        ...entry.item.system,
        description: { value: entry.item.system.description.value.replace('stupefed 1 for 1 minute', 'stupefied 1 for 1 minute') },
      },
    };
    expect(findNpcAbilityOverride(edited, 'unrelated text', 'will')).toBeNull();
    const d = parseSaveAbility(edited);
    expect(d.family).toBe('blocks');
    // The fixed spelling parses on its own; the failure degree is the grammar's.
    expect(d.degrees.failure.conditions.map((c) => c.slug)).toEqual(['stupefied', 'frightened']);
  });

  it('matches by name and save type only, and hands out a fresh copy', () => {
    const entry = entries.find((e) => e.actor === 'Argorth' && e.name === 'Unnatural Shriek');
    const plain = NPC_ABILITY_OVERRIDES.find((o) => o.name === 'Unnatural Shriek').verifiedText.join(' ');
    expect(findNpcAbilityOverride({ name: 'Other Shriek' }, plain, 'will')).toBeNull();
    expect(findNpcAbilityOverride({ name: 'Unnatural Shriek' }, plain, 'fortitude')).toBeNull();
    expect(findNpcAbilityOverride(entry.item, plain, 'will')).toBeNull(); // no name
    const a = findNpcAbilityOverride({ name: 'Unnatural Shriek' }, plain, 'will');
    a.degrees.failure.conditions.push({ slug: 'prone' });
    const b = findNpcAbilityOverride({ name: 'Unnatural Shriek' }, plain, 'will');
    expect(b.degrees.failure.conditions).toHaveLength(2);
  });
});

describe('Shape Ice (#1608)', () => {
  const dragons = entries.filter((e) => e.name === 'Shape Ice');
  it('all six White Dragons resolve to one auto override with the alternative check', () => {
    expect(dragons).toHaveLength(6);
    for (const entry of dragons) {
      const d = parseSaveAbility(withName(entry));
      expect(d.mode, entry.actor).toBe('auto');
      expect(d.family, entry.actor).toBe('override');
      expect(d.save).toBe('reflex');
      expect(d.dc).toBe(15);
      expect(d.shape).toEqual({ areaType: 'burst', distanceFeet: 5, rangeFeet: 5 });
      expect(d.alternativeCheck).toEqual({ save: 'reflex', skill: 'acrobatics', dc: 15 });
      expect(d.groundOnly).toBe(true);
      expect(d.affectsAllies).toBe(true);
      expect(d.degrees.criticalSuccess.none).toBe(true);
      expect(d.degrees.success.none).toBe(true);
      expect(d.degrees.failure.conditions).toEqual([{ slug: 'prone', value: null, durationSeconds: null }]);
      expect(d.degrees.criticalFailure.conditions).toEqual([{ slug: 'prone', value: null, durationSeconds: null }]);
      expect(d.degrees.criticalFailure.gmNote).toMatch(/move the creature off the ice/);
    }
  });
  it('a changed verified text no longer matches', () => {
    const entry = dragons[0];
    const html = entry.item.system.description.value.replace('up to 10 feet across', 'up to 20 feet across');
    const changed = withName({ ...entry, item: { ...entry.item, system: { ...entry.item.system, description: { value: html } } } });
    expect(parseSaveAbility(changed)?.family).not.toBe('override');
  });
});

describe('Steal Knowledge (#1609)', () => {
  const rows = entries.filter((e) => e.name === 'Steal Knowledge');
  const DCS = { 'Whisper Dragon (Young)': 23, 'Whisper Dragon (Young, Spellcaster)': 23, 'Whisper Dragon (Adult)': 28, 'Whisper Dragon (Adult, Spellcaster)': 28, 'Whisper Dragon (Ancient)': 35, 'Whisper Dragon (Ancient, Spellcaster)': 35 };

  it('all six Whisper Dragons resolve to the override with their own DC and a Will save', () => {
    expect(rows).toHaveLength(6);
    for (const entry of rows) {
      const d = parseSaveAbility(withName(entry));
      expect(d.mode, entry.actor).toBe('auto');
      expect(d.family, entry.actor).toBe('override');
      expect(d.save).toBe('will');
      expect(d.dc, entry.actor).toBe(DCS[entry.actor]);
    }
  });

  it('failure is a -1/+1 pair, critical failure -2/+2, success and critical success nothing', () => {
    const d = parseSaveAbility(withName(rows[0]));
    expect(d.degrees.criticalSuccess.none).toBe(true);
    expect(d.degrees.success.none).toBe(true);
    expect(d.degrees.failure.effects).toEqual([{ kind: 'chosenSkillPair', pick: 'targetHighest', magnitude: 1, durationSeconds: 60 }]);
    expect(d.degrees.criticalFailure.effects).toEqual([{ kind: 'chosenSkillPair', pick: 'targetHighest', magnitude: 2, durationSeconds: 60 }]);
  });

  it('a changed text does not match the override', () => {
    const entry = rows[0];
    const changed = { ...withName(entry), system: { ...entry.item.system, description: { value: entry.item.system.description.value.replace('the penalty is \u20132', 'the penalty is \u20133') } } };
    expect(parseSaveAbility(changed)?.family).not.toBe('override');
  });
});

describe('Unveil Secret (#1612)', () => {
  const rows = entries.filter((e) => e.name === 'Unveil Secret');
  const DCS = { 'Whisper Dragon (Adult)': 30, 'Whisper Dragon (Adult, Spellcaster)': 30, 'Whisper Dragon (Ancient)': 37, 'Whisper Dragon (Ancient, Spellcaster)': 37 };

  it('all four Whisper Dragon rows resolve to the override with their own DC, a Will save and two actions', () => {
    expect(rows).toHaveLength(4);
    for (const entry of rows) {
      const d = parseSaveAbility(withName(entry));
      expect(d.mode, entry.actor).toBe('auto');
      expect(d.family, entry.actor).toBe('override');
      expect(d.save).toBe('will');
      expect(d.dc, entry.actor).toBe(DCS[entry.actor]);
      expect(d.cost, entry.actor).toBe(2);
    }
  });

  it('a (critical) failure is Frightened 1 for a minute plus the secret effect; a (critical) success is nothing', () => {
    const d = parseSaveAbility(withName(rows[0]));
    expect(d.degrees.criticalSuccess.none).toBe(true);
    expect(d.degrees.success.none).toBe(true);
    for (const key of ['failure', 'criticalFailure']) {
      expect(d.degrees[key].conditions).toEqual([{ slug: 'frightened', value: 1, durationSeconds: 60 }]);
      expect(d.degrees[key].effects).toEqual([{ kind: 'unveilSecret', durationSeconds: 60 }]);
    }
  });

  it('is offered within 60 feet', () => {
    const d = parseSaveAbility(withName(rows[0]));
    expect(d.shape).toMatchObject({ rangeFeet: 60 });
  });

  it('a changed text does not match the override', () => {
    const entry = rows[0];
    const changed = { ...withName(entry), system: { ...entry.item.system, description: { value: entry.item.system.description.value.replace('this is a misfortune effect', 'this is a fortune effect').replace('misfortune effect', 'fortune effect') } } };
    expect(parseSaveAbility(changed)?.family).not.toBe('override');
  });
});

describe('Corrupt Water (#1610)', () => {
  const dragons = entries.filter((e) => e.name === 'Corrupt Water');
  // Scarhorn (level 14, DC 31) and Ilthuliak (level 21, DC 41) are not in the
  // slice; their item text is the pf2e pack's (seven-dooms-for-sandpoint-bestiary,
  // kingmaker-bestiary), identical to the Black Dragons' except the DC.
  const withDc = (dc) => ({
    ...withName(dragons[0]),
    system: { ...dragons[0].item.system, description: { value: dragons[0].item.system.description.value.replace('dc:28', `dc:${dc}`) } },
  });

  it('the four Black Dragon rows plus Scarhorn and Ilthuliak resolve to the override with their own DC', () => {
    expect(dragons).toHaveLength(4);
    const rows = [...dragons.map((e) => [withName(e), /dc:(\d+)/.exec(e.item.system.description.value)[1]]), [withDc(31), '31'], [withDc(41), '41']];
    for (const [item, dc] of rows) {
      const d = parseSaveAbility(item);
      expect(d.mode).toBe('auto');
      expect(d.family).toBe('override');
      expect(d.save).toBe('will');
      expect(d.dc).toBe(Number(dc));
      expect(d.shape).toEqual({ areaType: 'emanation', distanceFeet: 90 });
      expect(d.affectsAllies).toBe(false);
      expect(d.targetFilter.requiresAtRiskLiquids).toBe(true);
      expect(d.frequency).toMatchObject({ max: 1, per: 'day' });
      expect(d.degrees.criticalSuccess.none).toBe(true);
      expect(d.degrees.success.none).toBe(true);
      for (const key of ['failure', 'criticalFailure']) {
        expect(d.degrees[key].none).toBe(false);
        expect(d.degrees[key].effects).toEqual([{ kind: 'destroyLiquids' }]);
        expect(d.degrees[key].gmNote).toContain('10 cubic feet of liquid within 90 feet is permanently befouled');
      }
    }
  });

  it('a changed verified text disables the entry', () => {
    const e = dragons[0];
    const edited = {
      ...withName(e),
      system: { ...e.item.system, description: { value: e.item.system.description.value.replace('lower level than the dragon', 'higher level than the dragon') } },
    };
    expect(parseSaveAbility(edited).family).not.toBe('override');
  });
});
