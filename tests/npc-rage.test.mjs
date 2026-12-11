import { describe, it, expect } from 'vitest';
import {
  validateRageTable, rageEntryFor, rageMarkerRules, grantedTempHp, applyTempHp, tempHpAfterRage, rageEnds,
  concentrateBanDrops, rageDismissible, setRageTable, getRageTable,
} from '../scripts/npc-rage.mjs';
import { descriptionHash } from '../scripts/npc-prose-table.mjs';

// #1668: the pure half of the NPC rage and frenzy family (the table, the marker's rules, the temp HP and end rules).
const base = () => ({
  key: 'rage|sample', name: 'Rage', descriptionHash: '0123456789abcd', cost: 1, startsRage: true,
  requirements: [{ type: 'notHasCondition', slug: 'fatigued' }],
  tempHp: 9, ac: { delta: -1 }, speedBonusFeet: 10,
  damage: [{ applies: 'melee', bonus: 8 }],
  concentrateBan: 'exceptSeekAndRage', noVoluntaryStop: false,
  endsWhen: ['duration', 'noPerceivedEnemies', 'unconscious', 'combatEnd'],
  durationSeconds: 60, fatiguedAfter: false, cooldown: '10',
  reviewer: 'text read against the real item (Recon Scout)',
});
const valid = (e) => validateRageTable({ version: 1, entries: [e] });

describe('validateRageTable', () => {
  it('accepts a full entry', () => {
    const { entries, problems } = valid(base());
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(1);
  });
  it('accepts a formula temp HP, a null temp HP, absolute AC, dice, persistent dice, weakness and modifiers', () => {
    const e = {
      ...base(), tempHp: { formula: 'level+con' }, ac: { absolute: 27 },
      damage: [{ applies: 'weapon', weaponMatch: 'spear', bonus: 4, persistent: { formula: '2d6', type: 'bleed' } }, { applies: 'strike', dice: { formula: '1d4', type: 'electricity' } }],
      absoluteStrikes: [{ weaponMatch: 'spear', formula: '2d6+15' }],
      weakness: [{ type: 'unholy', value: 10 }],
      modifiers: [{ selector: 'will', type: 'untyped', value: -2 }],
    };
    expect(valid(e).problems).toEqual([]);
    expect(valid({ ...base(), tempHp: null, ac: null }).problems).toEqual([]);
    expect(valid({ ...base(), ac: { delta: -2, absolute: 33 }, cost: 0, startsRage: false }).problems).toEqual([]);
    expect(valid({ ...base(), damage: [{ applies: 'melee', bonus: 6, damageType: 'electricity' }, { applies: 'melee', bonus: 12, agileHalved: true }] }).problems).toEqual([]);
  });
  it('rejects an unknown end condition, a missing hash and a negative number', () => {
    expect(valid({ ...base(), endsWhen: ['duration', 'soberUp'] }).problems.join()).toMatch(/endsWhen/);
    expect(valid({ ...base(), descriptionHash: undefined }).problems.join()).toMatch(/descriptionHash/);
    expect(valid({ ...base(), tempHp: -3 }).problems.join()).toMatch(/tempHp/);
    expect(valid({ ...base(), speedBonusFeet: -10 }).problems.join()).toMatch(/speedBonusFeet/);
    expect(valid({ ...base(), durationSeconds: 0 }).problems.join()).toMatch(/durationSeconds/);
  });
  it('rejects endsWhen without duration', () => {
    expect(valid({ ...base(), endsWhen: ['unconscious'] }).problems.join()).toMatch(/duration/);
  });
  it('rejects an unknown concentrate ban, a bad cooldown and a bad requirement', () => {
    expect(valid({ ...base(), concentrateBan: 'sometimes' }).problems.join()).toMatch(/concentrateBan/);
    expect(valid({ ...base(), cooldown: 'soon' }).problems.join()).toMatch(/cooldown/);
    expect(valid({ ...base(), requirements: [{ type: 'isDrunk' }] }).problems.join()).toMatch(/requirements/);
    expect(valid({ ...base(), startsRage: undefined }).problems.join()).toMatch(/startsRage/);
  });
  it('drops a duplicate key or name and hash and keeps the rest', () => {
    const second = { ...base(), key: 'rage|other', descriptionHash: 'abcdefabcdef01' };
    const { entries, problems } = validateRageTable({ version: 1, entries: [base(), base(), second] });
    expect(entries.map((e) => e.key)).toEqual(['rage|sample', 'rage|other']);
    expect(problems.join()).toMatch(/duplicate/);
  });
  it('rejects a table that is not an object with entries', () => {
    expect(validateRageTable(null).problems).toHaveLength(1);
    expect(validateRageTable({ entries: 3 }).problems).toHaveLength(1);
  });
});

describe('rageEntryFor', () => {
  it('matches by name and description hash only', () => {
    const html = '<p>Effect The recon scout gains 9 temporary Hit Points.</p>';
    const entry = { ...base(), descriptionHash: descriptionHash(html) };
    const item = { name: 'Rage', system: { description: { value: html } } };
    expect(rageEntryFor(item, [entry])).toBe(entry);
    expect(rageEntryFor({ ...item, system: { description: { value: html.replace('gains', 'grants') } } }, [entry])).toBeNull();
    expect(rageEntryFor({ ...item, name: 'Fury' }, [entry])).toBeNull();
    expect(rageEntryFor(item, [])).toBeNull();
  });
  it('reads the cached table by default', () => {
    const html = '<p>x</p>';
    setRageTable([{ ...base(), descriptionHash: descriptionHash(html) }]);
    expect(getRageTable()).toHaveLength(1);
    expect(rageEntryFor({ name: 'Rage', system: { description: { value: html } } })).not.toBeNull();
    setRageTable(null);
    expect(getRageTable()).toEqual([]);
  });
});

describe('temp HP', () => {
  it('grantedTempHp reads a number, a level plus Con formula and null', () => {
    expect(grantedTempHp(base(), {})).toBe(9);
    expect(grantedTempHp({ ...base(), tempHp: { formula: 'level+con' } }, { level: 7, system: { abilities: { con: { mod: 3 } } } })).toBe(10);
    expect(grantedTempHp({ ...base(), tempHp: { formula: 'level+con' } }, { system: { details: { level: { value: 4 } }, abilities: { con: { mod: 2 } } } })).toBe(6);
    expect(grantedTempHp({ ...base(), tempHp: null }, {})).toBe(0);
  });
  it('applyTempHp takes the larger value: below, equal and above the grant', () => {
    expect(applyTempHp(4, 12)).toEqual({ next: 12, grantedTo: 12 });
    expect(applyTempHp(12, 12)).toEqual({ next: 12, grantedTo: 0 });
    expect(applyTempHp(15, 12)).toEqual({ next: 15, grantedTo: 0 });
    expect(applyTempHp(0, 0)).toEqual({ next: 0, grantedTo: 0 });
    expect(applyTempHp(undefined, 5)).toEqual({ next: 5, grantedTo: 5 });
  });
  it("tempHpAfterRage removes the rage's own temp HP and keeps a larger foreign value", () => {
    expect(tempHpAfterRage(12, { grantedTo: 12 })).toBe(0);
    expect(tempHpAfterRage(7, { grantedTo: 12 })).toBe(0);
    expect(tempHpAfterRage(20, { grantedTo: 12 })).toBe(20);
    expect(tempHpAfterRage(15, { grantedTo: 0 })).toBe(15);
    expect(tempHpAfterRage(3, null)).toBe(3);
  });
});

describe('rageEnds', () => {
  const entry = base();
  const record = { startedAt: 1000 };
  const idle = { entry, record, now: 1010, enemiesPerceived: true, unconscious: false, combatEnded: false };
  it('is null while nothing ended', () => expect(rageEnds(idle)).toBeNull());
  it('ends by duration once the minute passed', () => {
    expect(rageEnds({ ...idle, now: 1059 })).toBeNull();
    expect(rageEnds({ ...idle, now: 1060 })).toBe('duration');
  });
  it('ends when no enemy is perceived, on unconsciousness and at combat end', () => {
    expect(rageEnds({ ...idle, enemiesPerceived: false })).toBe('noPerceivedEnemies');
    expect(rageEnds({ ...idle, unconscious: true })).toBe('unconscious');
    expect(rageEnds({ ...idle, combatEnded: true })).toBe('combatEnd');
  });
  it('ignores a condition the entry does not list', () => {
    const tainted = { ...entry, endsWhen: ['duration', 'unconscious', 'combatEnd'] };
    expect(rageEnds({ ...idle, entry: tainted, enemiesPerceived: false })).toBeNull();
    const noUnc = { ...entry, endsWhen: ['duration'] };
    expect(rageEnds({ ...idle, entry: noUnc, unconscious: true, combatEnded: true })).toBeNull();
  });
  it('treats an unreadable perception as perceived (never ends a rage on a guess)', () => {
    expect(rageEnds({ ...idle, enemiesPerceived: null })).toBeNull();
  });
});

describe('concentrateBanDrops', () => {
  const item = (traits, name = 'Thing') => ({ name, system: { traits: { value: traits } } });
  const ban = (b) => ({ ...base(), concentrateBan: b });
  it('keeps Seek and a rage-trait action; drops other concentrate actions', () => {
    expect(concentrateBanDrops(ban('exceptSeekAndRage'), item(['concentrate'], 'Seek'))).toBe(false);
    expect(concentrateBanDrops(ban('exceptSeekAndRage'), item(['concentrate', 'rage'], 'Renewed Vigor'))).toBe(false);
    expect(concentrateBanDrops(ban('exceptSeekAndRage'), item(['concentrate', 'emotion'], 'Calm'))).toBe(true);
    expect(concentrateBanDrops(ban('exceptSeekAndRage'), item(['attack'], 'Claw'))).toBe(false);
  });
  it('exceptSeekRageAndCast also keeps Casting a Spell', () => {
    expect(concentrateBanDrops(ban('exceptSeekRageAndCast'), { type: 'spell', name: 'Fireball', system: { traits: { value: ['concentrate'] } } })).toBe(false);
    expect(concentrateBanDrops(ban('exceptSeekAndRage'), { type: 'spell', name: 'Fireball', system: { traits: { value: ['concentrate'] } } })).toBe(true);
  });
  it('exceptSeekAndCast keeps a cast and Seek but drops a rage-trait action; exceptRage drops Seek', () => {
    expect(concentrateBanDrops(ban('exceptSeekAndCast'), { type: 'spell', name: 'Bolt', system: { traits: { value: [] } } })).toBe(false);
    expect(concentrateBanDrops(ban('exceptSeekAndCast'), item(['concentrate'], 'Seek'))).toBe(false);
    expect(concentrateBanDrops(ban('exceptSeekAndCast'), item(['concentrate', 'rage']))).toBe(true);
    expect(concentrateBanDrops(ban('exceptRage'), item(['concentrate'], 'Seek'))).toBe(true);
    expect(concentrateBanDrops(ban('exceptRage'), item(['concentrate', 'rage']))).toBe(false);
  });
  it('a cast candidate whose spell lacks the trait still counts as a concentrate action', () => {
    expect(concentrateBanDrops(ban('exceptSeekAndRage'), { type: 'spell', name: 'Bolt', system: { traits: { value: ['fire'] } } })).toBe(true);
    expect(concentrateBanDrops(ban('exceptSeekAndRage'), { name: 'Bolt', system: { traits: { value: ['fire'] } } }, { cast: true })).toBe(true);
    expect(concentrateBanDrops(ban('exceptSeekAndRage'), { name: 'Claw', system: { traits: { value: ['fire'] } } })).toBe(false);
  });
  it('exceptSeek drops a rage-trait concentrate action; all drops Seek too; none drops nothing', () => {
    expect(concentrateBanDrops(ban('exceptSeek'), item(['concentrate', 'rage']))).toBe(true);
    expect(concentrateBanDrops(ban('exceptSeek'), item(['concentrate'], 'Seek'))).toBe(false);
    expect(concentrateBanDrops(ban('all'), item(['concentrate'], 'Seek'))).toBe(true);
    expect(concentrateBanDrops(ban('none'), item(['concentrate']))).toBe(false);
  });
  it('keeps an item with a missing trait list or no item', () => {
    expect(concentrateBanDrops(ban('exceptSeekAndRage'), { name: 'X', system: {} })).toBe(false);
    expect(concentrateBanDrops(ban('exceptSeekAndRage'), null)).toBe(false);
  });
});

describe('rageDismissible', () => {
  it('is true unless the creature cannot voluntarily stop', () => {
    expect(rageDismissible(base())).toBe(true);
    expect(rageDismissible({ ...base(), noVoluntaryStop: true })).toBe(false);
  });
});

describe('rageMarkerRules', () => {
  it('builds the AC delta, the damage bonus and the Speed bonus without a rage predicate', () => {
    const rules = rageMarkerRules(base());
    expect(rules).toContainEqual({ key: 'FlatModifier', selector: 'ac', type: 'untyped', value: -1, slug: 'module-rage' });
    expect(rules).toContainEqual({ key: 'FlatModifier', selector: 'melee-strike-damage', type: 'untyped', value: 8, slug: 'module-rage' });
    expect(rules).toContainEqual({ key: 'FlatModifier', selector: 'land-speed', type: 'status', value: 10, slug: 'module-rage' });
    expect(JSON.stringify(rules)).not.toMatch(/self:effect:rage/);
  });
  it('builds absolute AC, weapon and dice damage, persistent dice, weakness and modifiers', () => {
    const rules = rageMarkerRules({
      ...base(), ac: { absolute: 27 }, speedBonusFeet: undefined, damage: [
        { applies: 'weapon', weaponMatch: 'spear', bonus: 4, persistent: { formula: '2d6', type: 'bleed' } },
        { applies: 'strike', dice: { formula: '1d4', type: 'electricity' } },
      ],
      weakness: [{ type: 'unholy', value: 10 }],
      modifiers: [{ selector: 'will', type: 'untyped', value: -2 }, { selector: 'spell-dc', type: 'status', value: 2 }],
    });
    expect(rules).toContainEqual({ key: 'ActiveEffectLike', mode: 'override', path: 'system.attributes.ac.value', value: 27, slug: 'module-rage' });
    // a delta wins over the text's own absolute AC (the rule stays right for an elite or weak creature)
    expect(rageMarkerRules({ ...base(), ac: { delta: -2, absolute: 27 } })).toContainEqual({ key: 'FlatModifier', selector: 'ac', type: 'untyped', value: -2, slug: 'module-rage' });
    expect(rageMarkerRules({ ...base(), ac: { delta: -1, type: 'status' } })).toContainEqual({ key: 'FlatModifier', selector: 'ac', type: 'status', value: -1, slug: 'module-rage' });
    const typed = rageMarkerRules({ ...base(), damage: [{ applies: 'melee', bonus: 6, damageType: 'electricity' }, { applies: 'melee', bonus: 2, agileHalved: true }] });
    expect(typed).toContainEqual({ key: 'FlatModifier', selector: 'melee-strike-damage', type: 'untyped', value: 6, damageType: 'electricity', slug: 'module-rage' });
    expect(typed).toContainEqual({ key: 'AdjustModifier', selector: 'melee-strike-damage', mode: 'multiply', predicate: ['item:trait:agile'], priority: 95, value: 0.5, slug: 'module-rage' });
    expect(rules).toContainEqual({ key: 'FlatModifier', selector: 'spear-damage', type: 'untyped', value: 4, slug: 'module-rage' });
    expect(rules).toContainEqual({ key: 'DamageDice', selector: 'spear-damage', diceNumber: 2, dieSize: 'd6', damageType: 'bleed', category: 'persistent', slug: 'module-rage' });
    expect(rules).toContainEqual({ key: 'DamageDice', selector: 'strike-damage', diceNumber: 1, dieSize: 'd4', damageType: 'electricity', slug: 'module-rage' });
    expect(rules).toContainEqual({ key: 'Weakness', type: 'unholy', value: 10, slug: 'module-rage' });
    expect(rules).toContainEqual({ key: 'FlatModifier', selector: 'will', type: 'untyped', value: -2, slug: 'module-rage' });
    expect(rules.some((r) => r.selector === 'all-speeds')).toBe(false);
  });
  it('is empty for a bare temp HP entry and a fresh array each call', () => {
    const bare = { ...base(), ac: null, speedBonusFeet: undefined, damage: [] };
    expect(rageMarkerRules(bare)).toEqual([]);
    expect(rageMarkerRules(base())).not.toBe(rageMarkerRules(base()));
  });
});
