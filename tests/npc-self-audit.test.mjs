// tests/npc-self-audit.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, afterEach } from 'vitest';
import { parseSelfAbility } from '../scripts/npc-self-parse.mjs';
import { validateProseTable } from '../scripts/npc-prose-table.mjs';
import { validateTriggerTable } from '../scripts/npc-trigger-abilities.mjs';
import { validateEventTable } from '../scripts/npc-event-history.mjs';
import { validateNearbyTable } from '../scripts/npc-nearby-creature.mjs';
import { validateRiderTable } from '../scripts/npc-spell-weapon-riders.mjs';
import { validateDrainTable } from '../scripts/npc-drain.mjs';
import { validateInitiativeActionsTable } from '../scripts/npc-initiative-actions.mjs'; // #2051
import { validateChooseOneTable } from '../scripts/npc-choose-one.mjs';
import { validatePossessionTable } from '../scripts/npc-fungal-possession.mjs';
import { validateRageTable, setRageTable } from '../scripts/npc-rage.mjs';
import { handlersFor, classifyRemainder, GAP_SHAPES, NON_GAP_SHAPES, auditRow, buildAudit, ratchetViolations, SCREENED_SHAPES, isOwned } from '../tools/npc-self-audit.mjs';

const { entries } = JSON.parse(readFileSync(new URL('./fixtures/npc-self-ability-slice.json', import.meta.url), 'utf8'));
const prose = validateProseTable(JSON.parse(readFileSync(new URL('../data/npc-prose-abilities.json', import.meta.url), 'utf8'))).entries;
const find = (actor, name) => {
  const entry = entries.find((e) => e.actor === actor && e.name === name);
  if (!entry) throw new Error(`no slice row ${actor}: ${name}`);
  return entry;
};

// #1668: pf2e 8.7.2's Ragewight Rage carries a selfEffect instead of the text link to the barbarian's Effect: Rage that the
// 8.5.0 text had. The shape these tests pin (a link to a character's effect) is the 8.5.0 form, so build that row from the real one.
const LINK = '<p>@UUID[Compendium.pf2e.feat-effects.Item.z3uyCMBddrPK5umr]{Effect: Rage}</p>';
const withCharacterLink = (row) => {
  const system = { ...row.item.system, selfEffect: null, description: { value: `${row.item.system.description.value}\n${LINK}` } };
  return { ...row, item: { ...row.item, system } };
};

describe('classifyRemainder (#1024)', () => {
  // Real not-offered rows, one per shape (chosen from the audited remainder).
  it.each([
    ['Ragewight (3-4)', 'Rage', 'characterLinkedEffect'],
    ['Areelu Vorlesh', 'Undying Myth', 'statefulResource'],
    ['Khurfel', 'Wicked Bite', 'conditionalRider'],
    ['Capstan Swabbie', 'Jury-Rig', 'multiStep'],
  ])('%s: %s -> %s', (actor, name, shape) => {
    const row = actor.startsWith('Ragewight') ? withCharacterLink(find(actor, name)) : find(actor, name);
    expect(parseSelfAbility(row.item)).toBeNull();
    const result = classifyRemainder(row.item, prose);
    expect(result.shape).toBe(shape);
    expect(result.blockedBy).toEqual(expect.any(String));
  });

  it('classifies Strike riders, non-self-buffs, requirement predicates and target/self-effect gaps from real rows', () => {
    const shapeOf = (name) => {
      const row = entries.find((e) => e.name === name && !parseSelfAbility(e.item));
      return classifyRemainder(row.item, prose).shape;
    };
    expect(shapeOf('Break Legs!')).toBe('strikeRider');
    expect(shapeOf('Caustic Mucus')).toBe('notSelfBuff');
    expect(shapeOf('Drink Blood')).toBe('requirementPredicate');
    expect(shapeOf('Harden Chitin')).toBe('selfEffectOutsideGrammar');
    expect(shapeOf('Guiding Words')).toBe('unmodeledTarget');
  });

  it('a row claimed by the save parser is handledElsewhere with no blockedBy', () => {
    const row = find('Vaklish', 'Disturbing Vision');
    expect(classifyRemainder(row.item, prose)).toEqual({ shape: 'handledElsewhere', blockedBy: null, handlers: ['save'] });
  });

  it('lists every claiming handler, sorted, independent of prose-entry order', () => {
    const item = find('Vaklish', 'Disturbing Vision').item;
    const fakeEntry = { name: item.name, fixture: { descriptionHash: 'x' } };
    expect(handlersFor(item, [fakeEntry])).toEqual(['save']);
    // Make the prose entry match by hash: reuse the real hash function.
    return import('../scripts/npc-prose-table.mjs').then(({ descriptionHash }) => {
      const hit = { name: item.name, fixture: { descriptionHash: descriptionHash(item.system.description.value) } };
      const other = { name: 'Other', fixture: { descriptionHash: 'y' } };
      expect(handlersFor(item, [hit, other])).toEqual(['prose', 'save']);
      expect(handlersFor(item, [other, hit])).toEqual(['prose', 'save']);
    });
  });

  it('a throwing parser is not a handler and does not throw', () => {
    const bad = { type: 'action', system: null };
    expect(handlersFor(bad, prose)).toEqual([]);
    expect(() => classifyRemainder(bad, prose)).not.toThrow();
  });

  it('has disjoint gap and non-gap shape lists', () => {
    expect(GAP_SHAPES.filter((s) => NON_GAP_SHAPES.includes(s))).toEqual([]);
  });

  it('classifies no real not-offered slice row as unclassified', () => {
    const unclassified = entries
      .filter((e) => !parseSelfAbility(e.item))
      .filter((e) => classifyRemainder(e.item, prose).shape === 'unclassified')
      .map((e) => `${e.actor}: ${e.name}`);
    expect(unclassified).toEqual([]);
  });
});

describe('auditRow / buildAudit / ratchetViolations (#1024)', () => {
  const offered = entries.find((e) => parseSelfAbility(e.item)?.family === 'selfHeal');
  const rows = entries.map((e) => auditRow(e, prose));

  it('an offered row has family and summary, no shape', () => {
    const row = auditRow(offered, prose);
    expect(row).toMatchObject({ creature: offered.actor, ability: offered.name, family: 'selfHeal', summary: expect.any(String) });
    expect(row.summary).not.toBe('');
    expect(row).not.toHaveProperty('shape');
  });

  it('a not-offered row has a null family and summary plus its shape', () => {
    const row = auditRow(find('Khurfel', 'Wicked Bite'), prose);
    expect(row).toMatchObject({ family: null, summary: null, shape: 'conditionalRider' });
  });

  it('same ability name on two creatures is one ranked group; different text stays separate rows', () => {
    const a = withCharacterLink(find('Ragewight (3-4)', 'Rage'));
    const b = withCharacterLink(find('Ragewight (5-6)', 'Rage'));
    const audit = buildAudit([auditRow(a, prose), auditRow(b, prose)]);
    expect(audit.remainder.ranked).toHaveLength(1);
    expect(audit.remainder.ranked[0]).toMatchObject({ ability: 'Rage', creatureCount: 2, shape: 'characterLinkedEffect' });
    expect(audit.rows).toHaveLength(2);
  });

  it('is deterministic and ranks by creature count then name', () => {
    const one = JSON.stringify(buildAudit(rows));
    expect(JSON.stringify(buildAudit(rows))).toBe(one);
    const ranked = buildAudit(rows).remainder.ranked;
    for (let i = 1; i < ranked.length; i += 1) {
      const [p, c] = [ranked[i - 1], ranked[i]];
      expect(p.creatureCount > c.creatureCount || (p.creatureCount === c.creatureCount && p.ability.localeCompare(c.ability) <= 0)).toBe(true);
    }
  });

  it('echoes tickets only for shapes present, onto ranked groups', () => {
    const audit = buildAudit(rows, { conditionalRider: 5, noSuchShape: 9 });
    expect(audit.shapeTickets).toEqual({ conditionalRider: 5 });
    expect(audit.remainder.ranked.find((g) => g.shape === 'conditionalRider').ticket).toBe(5);
    expect(audit.offeredCount + audit.notOfferedCount).toBe(rows.length);
  });

  it('abilityTickets overrides the shape ticket for that ability only, echoes the map, drops absent abilities (#1584)', () => {
    const base = buildAudit(rows, { conditionalRider: 5, characterLinkedEffect: 1584 });
    expect(buildAudit(rows, { conditionalRider: 5, characterLinkedEffect: 1584 }, {})).toEqual(base);
    const audit = buildAudit(rows, { characterLinkedEffect: 1584 }, { 'Blood Frenzy': 1669, 'No Such Ability': 7, Rage: { neverOffered: 'cooldown timer' } });
    expect(audit.abilityTickets).toEqual({ 'Blood Frenzy': 1669, Rage: { neverOffered: 'cooldown timer' } });
    const by = (a) => audit.remainder.ranked.find((g) => g.ability === a);
    expect(by('Blood Frenzy').ticket).toBe(1669);
    expect(by('Fanatical Frenzy').ticket).toBe(1584);
    expect(by('Rage')).not.toHaveProperty('ticket');
    expect(by('Rage').neverOffered).toBe('cooldown timer');
    const other = audit.remainder.ranked.find((g) => g.shape === 'conditionalRider');
    expect(other).not.toHaveProperty('ticket');
    expect(buildAudit(rows, { conditionalRider: 5 }).abilityTickets).toEqual({});
  });

  it('SCREENED_SHAPES names characterLinkedEffect, statefulResource, requirementPredicate, conditionalRider, multiStep, selfEffectOutsideGrammar and unmodeledTarget (#1584-#1590)', () => {
    expect(SCREENED_SHAPES).toEqual(['characterLinkedEffect', 'statefulResource', 'requirementPredicate', 'conditionalRider', 'multiStep', 'selfEffectOutsideGrammar', 'unmodeledTarget']);
  });

  it('an array owner yields a ranked entry with tickets and no ticket (#1587)', () => {
    const audit = buildAudit(rows, { conditionalRider: 5 }, { 'Blood Frenzy': [1688, 1701], Rage: 7 });
    const by = (a) => audit.remainder.ranked.find((g) => g.ability === a);
    expect(by('Blood Frenzy').tickets).toEqual([1688, 1701]);
    expect(by('Blood Frenzy')).not.toHaveProperty('ticket');
    expect(by('Rage').ticket).toBe(7);
    expect(by('Rage')).not.toHaveProperty('tickets');
    expect(audit.abilityTickets['Blood Frenzy']).toEqual([1688, 1701]);
  });

  it('isOwned accepts a number, a clean array of numbers or a neverOffered reason only (#1587)', () => {
    expect(isOwned(1688)).toBe(true);
    expect(isOwned([1, 2])).toBe(true);
    expect(isOwned({ neverOffered: 'r' })).toBe(true);
    expect(isOwned([])).toBe(false);
    expect(isOwned([1, 1])).toBe(false);
    expect(isOwned(['x'])).toBe(false);
    expect(isOwned(undefined)).toBe(false);
    expect(isOwned({})).toBe(false);
  });

  it('ratchet flags a lost row (and the floor), and a changed summary', () => {
    const idx = rows.findIndex((r) => r.family);
    const floor = rows.filter((r) => r.family).length;
    const lost = rows.map((r, i) => (i === idx ? { ...r, family: null, summary: null, shape: 'multiStep' } : r));
    expect(ratchetViolations(lost, rows, floor)).toEqual([
      `lost: ${rows[idx].creature}: ${rows[idx].ability}`,
      `offered count ${floor - 1} < ${floor}`,
    ]);
    const changed = rows.map((r, i) => (i === idx ? { ...r, summary: `${r.summary}; x` } : r));
    expect(ratchetViolations(changed, rows, floor)).toEqual([`changed: ${rows[idx].creature}: ${rows[idx].ability}`]);
    expect(ratchetViolations(rows, rows, floor)).toEqual([]);
  });
});

describe('handlersFor with the event-history table (#1688)', () => {
  const table = validateEventTable(JSON.parse(readFileSync(new URL('../data/npc-event-history-abilities.json', import.meta.url), 'utf8'))).entries;
  const slice = JSON.parse(readFileSync(new URL('./fixtures/npc-event-history-slice.json', import.meta.url), 'utf8')).entries;
  const asItem = (f) => ({ name: f.name, type: 'action', system: f.item.system });

  it('names eventHistory as the handler of each of the 13 built texts, and of nothing without the table', () => {
    for (const f of slice) {
      expect(handlersFor(asItem(f), [], undefined, table)).toContain('eventHistory');
      expect(handlersFor(asItem(f), [], undefined, undefined)).not.toContain('eventHistory');
    }
  });
  it('a changed description is not handled', () => {
    const f = slice[0];
    const item = asItem(f);
    item.system = { ...item.system, description: { value: `${item.system.description.value} changed` } };
    expect(handlersFor(item, [], undefined, table)).not.toContain('eventHistory');
  });
  it('classifyRemainder reports such a row as handledElsewhere with eventHistory', () => {
    expect(classifyRemainder(asItem(slice[0]), [], undefined, table)).toMatchObject({ shape: 'handledElsewhere', handlers: expect.arrayContaining(['eventHistory']) });
  });
});

describe('handlersFor with the trigger-ability table (#1699)', () => {
  const table = validateTriggerTable(JSON.parse(readFileSync(new URL('../data/npc-trigger-abilities.json', import.meta.url), 'utf8'))).entries;
  const slice = JSON.parse(readFileSync(new URL('./fixtures/npc-trigger-slice.json', import.meta.url), 'utf8')).entries;
  const asItem = (f) => ({ name: f.name, type: 'action', system: f.item.system });

  it('names triggerAbility as the handler of each of the six built texts, and of nothing without the table', () => {
    expect(slice).toHaveLength(6);
    for (const f of slice) {
      expect(handlersFor(asItem(f), [], undefined, undefined, table)).toContain('triggerAbility');
      expect(handlersFor(asItem(f), [], undefined, undefined, undefined)).not.toContain('triggerAbility');
    }
  });
  it('a changed description is not handled', () => {
    const item = asItem(slice[0]);
    item.system = { ...item.system, description: { value: `${item.system.description.value} changed` } };
    expect(handlersFor(item, [], undefined, undefined, table)).not.toContain('triggerAbility');
  });
  it('classifyRemainder reports such a row as handledElsewhere with triggerAbility', () => {
    expect(classifyRemainder(asItem(slice[0]), [], undefined, undefined, table)).toMatchObject({ shape: 'handledElsewhere', handlers: expect.arrayContaining(['triggerAbility']) });
  });
});

describe('handlersFor with the nearby-creature table (#1687)', () => {
  const table = validateNearbyTable(JSON.parse(readFileSync(new URL('../data/npc-nearby-creature-abilities.json', import.meta.url), 'utf8'))).entries;
  const slice = JSON.parse(readFileSync(new URL('./fixtures/npc-nearby-slice.json', import.meta.url), 'utf8')).entries;
  const asItem = (f) => ({ name: f.name, type: 'action', system: f.item.system });
  const offered = ['Feed on Despair', 'Consume Essence', 'Drink Emotions', 'Blood in the Water', 'Siphon Blood', 'Feed on Sorrow', 'Feed on Sickness']; // #2033: Feed on Sorrow (Popobawa, Ndede); #3234: Feed on Sickness (Sicklight Wisp)

  it('names nearbyCreature as the handler of each of the five reviewed texts, and of nothing without the table', () => {
    const five = slice.filter((f) => offered.includes(f.name) && f.actor !== 'Junth Rundel');
    expect(five).toHaveLength(8); // #2033: the five plus Feed on Sorrow on two actors; #3234: plus Feed on Sickness
    for (const f of five) {
      expect(handlersFor(asItem(f), [], undefined, undefined, undefined, table)).toContain('nearbyCreature');
      expect(handlersFor(asItem(f), [], undefined, undefined, undefined, undefined)).not.toContain('nearbyCreature');
    }
  });
  it('does not claim the left-out texts, nor a changed description', () => {
    for (const f of slice.filter((x) => !offered.includes(x.name) || x.actor === 'Junth Rundel')) {
      expect(handlersFor(asItem(f), [], undefined, undefined, undefined, table)).not.toContain('nearbyCreature');
    }
    const item = asItem(slice[0]);
    item.system = { ...item.system, description: { value: `${item.system.description.value} changed` } };
    expect(handlersFor(item, [], undefined, undefined, undefined, table)).not.toContain('nearbyCreature');
  });
  it('classifyRemainder reports such a row as handledElsewhere with nearbyCreature', () => {
    expect(classifyRemainder(asItem(slice[0]), [], undefined, undefined, undefined, table)).toMatchObject({ shape: 'handledElsewhere', handlers: expect.arrayContaining(['nearbyCreature']) });
  });
});

describe('handlersFor with the spell weapon rider table (#1700)', () => {
  const table = validateRiderTable(JSON.parse(readFileSync(new URL('../data/npc-spell-weapon-riders.json', import.meta.url), 'utf8'))).entries;
  const names = ['Breach the Pit', 'Breach the Outer Rifts', 'Breach the Abyss', 'Brimstone Blessing', 'Demon-Touched Weapon', 'Divine Weapon', 'Volcanic Purge'];
  const rows = entries.filter((e) => names.includes(e.name));
  const asItem = (e) => ({ name: e.name, type: 'action', system: e.item.system });

  it('names spellWeaponRider as the handler of all twelve rows, and of nothing without the table', () => {
    expect(rows).toHaveLength(12);
    for (const r of rows) {
      expect(handlersFor(asItem(r), [], undefined, undefined, undefined, undefined, table), `${r.actor}: ${r.name}`).toContain('spellWeaponRider');
      expect(handlersFor(asItem(r), [], undefined, undefined, undefined, undefined, undefined)).not.toContain('spellWeaponRider');
    }
  });
  it('does not claim the left-out texts, nor a changed description', () => {
    for (const r of entries.filter((e) => ['Shackling Cold', 'Necrotic Infusion'].includes(e.name))) {
      expect(handlersFor(asItem(r), [], undefined, undefined, undefined, undefined, table)).not.toContain('spellWeaponRider');
    }
    const item = asItem(rows[0]);
    item.system = { ...item.system, description: { value: `${item.system.description.value} changed` } };
    expect(handlersFor(item, [], undefined, undefined, undefined, undefined, table)).not.toContain('spellWeaponRider');
  });
  it('classifyRemainder reports such a row as handledElsewhere with spellWeaponRider', () => {
    expect(classifyRemainder(asItem(rows[0]), [], undefined, undefined, undefined, undefined, table)).toMatchObject({ shape: 'handledElsewhere', handlers: ['spellWeaponRider'] });
  });
});

describe('handlersFor with the drain table (#1684)', () => {
  const table = validateDrainTable(JSON.parse(readFileSync(new URL('../data/npc-drain-abilities.json', import.meta.url), 'utf8'))).entries;
  const slice = JSON.parse(readFileSync(new URL('./fixtures/npc-drain-slice.json', import.meta.url), 'utf8')).entries;
  const asItem = (f) => ({ name: f.name, type: 'action', system: f.item.system });
  const modeled = slice.filter((f) => handlersFor(asItem(f), [], undefined, undefined, undefined, undefined, undefined, table).includes('drain'));

  it('names drain as the handler of the reviewed texts, and of nothing without the table', () => {
    expect(modeled.length).toBeGreaterThanOrEqual(table.length);
    for (const f of modeled) expect(handlersFor(asItem(f), [], undefined, undefined, undefined, undefined, undefined)).not.toContain('drain');
  });
  it('does not claim a left-out text, nor a changed description', () => {
    const left = slice.find((f) => f.name === 'Drain Qi');
    expect(handlersFor(asItem(left), [], undefined, undefined, undefined, undefined, undefined, table)).not.toContain('drain');
    const item = asItem(modeled[0]);
    item.system = { ...item.system, description: { value: `${item.system.description.value} changed` } };
    expect(handlersFor(item, [], undefined, undefined, undefined, undefined, undefined, table)).not.toContain('drain');
  });
  it('classifyRemainder reports such a row as handledElsewhere with drain', () => {
    expect(classifyRemainder(asItem(modeled[0]), [], undefined, undefined, undefined, undefined, undefined, table)).toMatchObject({ shape: 'handledElsewhere', handlers: expect.arrayContaining(['drain']) });
  });
});

describe('handlersFor with the choose-one table (#1701)', () => {
  const table = validateChooseOneTable(JSON.parse(readFileSync(new URL('../data/npc-choose-one-abilities.json', import.meta.url), 'utf8'))).entries;
  const rows = entries.filter((e) => ['Wicked Bite', 'Debilitating Strike', 'Precise Debilitations'].includes(e.name));
  const asItem = (e) => ({ name: e.name, type: 'action', system: e.item.system });
  const handlers = (item, t) => handlersFor(item, [], undefined, undefined, undefined, undefined, undefined, undefined, t);

  it('names chooseOne as the handler of all thirteen rows, and of nothing without the table', () => {
    expect(rows).toHaveLength(13);
    for (const r of rows) {
      expect(handlers(asItem(r), table), `${r.actor}: ${r.name}`).toEqual(['chooseOne']);
      expect(handlers(asItem(r), undefined), `${r.actor}: ${r.name}`).not.toContain('chooseOne');
    }
  });
  it('does not claim a changed description or a left-out ability', () => {
    const item = asItem(rows[0]);
    item.system = { ...item.system, description: { value: `${item.system.description.value} changed` } };
    expect(handlers(item, table)).not.toContain('chooseOne');
    for (const r of entries.filter((e) => ['Read the Cards', 'Warning Hoot', 'Unleash Psyche'].includes(e.name))) {
      expect(handlers(asItem(r), table), `${r.actor}: ${r.name}`).not.toContain('chooseOne');
    }
  });
  it('classifyRemainder and auditRow report such a row as handledElsewhere with chooseOne', () => {
    expect(classifyRemainder(asItem(rows[0]), [], undefined, undefined, undefined, undefined, undefined, undefined, table)).toMatchObject({ shape: 'handledElsewhere', handlers: ['chooseOne'], blockedBy: null });
    expect(auditRow(rows[0], [], undefined, undefined, undefined, undefined, undefined, undefined, table)).toMatchObject({ family: null, shape: 'handledElsewhere', handlers: ['chooseOne'] });
  });
});

describe('handlersFor with the initiative-actions table (#2051)', () => {
  const initTable = validateInitiativeActionsTable(JSON.parse(readFileSync(new URL('../data/npc-initiative-actions.json', import.meta.url), 'utf8'))).entries;
  const rows = entries.filter((e) => ['Read the Cards', 'Warning Hoot'].includes(e.name));
  const asItem = (e) => ({ name: e.name, type: 'action', system: e.item.system });
  const handlers = (item, t) => handlersFor(item, [], undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, t);

  it('names initiativeAction as the handler of both rows (the slice dedupes the 17 and 2 creatures), and of nothing without the table', () => {
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(handlers(asItem(r), initTable), `${r.actor}: ${r.name}`).toEqual(['initiativeAction']);
      expect(handlers(asItem(r), undefined), `${r.actor}: ${r.name}`).not.toContain('initiativeAction');
    }
  });
  it('does not claim a changed description or another ability', () => {
    const item = asItem(rows[0]);
    item.system = { ...item.system, description: { value: `${item.system.description.value} changed` } };
    expect(handlers(item, initTable)).not.toContain('initiativeAction');
    for (const r of entries.filter((e) => !['Read the Cards', 'Warning Hoot'].includes(e.name))) expect(handlers(asItem(r), initTable), `${r.actor}: ${r.name}`).not.toContain('initiativeAction');
  });
  it('classifyRemainder and auditRow report such a row as handledElsewhere with initiativeAction', () => {
    const args = [[], undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, initTable];
    expect(classifyRemainder(asItem(rows[0]), ...args)).toMatchObject({ shape: 'handledElsewhere', handlers: ['initiativeAction'], blockedBy: null });
    expect(auditRow(rows[0], ...args)).toMatchObject({ family: null, shape: 'handledElsewhere', handlers: ['initiativeAction'] });
  });
});

describe('handlersFor with the triggered frenzies (#1669)', () => {
  const rageEntries = validateRageTable(JSON.parse(readFileSync(new URL('../data/npc-rage-abilities.json', import.meta.url), 'utf8'))).entries;
  const rows = entries.filter((e) => /^(Blood|Poison) Frenzy$/.test(e.name));
  afterEach(() => setRageTable(null));

  it('names triggeredFrenzy as the handler of each Blood Frenzy and Poison Frenzy row, and of nothing without the table', () => {
    expect(rows.length).toBeGreaterThanOrEqual(5);
    for (const r of rows) {
      setRageTable(rageEntries);
      expect(handlersFor(r.item, [], undefined, undefined, undefined), `${r.actor}: ${r.name}`).toContain('triggeredFrenzy');
      expect(classifyRemainder(r.item, [], undefined, undefined, undefined), `${r.actor}: ${r.name}`).toMatchObject({ shape: 'handledElsewhere', blockedBy: null });
      setRageTable(null);
      expect(handlersFor(r.item, [], undefined, undefined, undefined), `${r.actor}: ${r.name}`).not.toContain('triggeredFrenzy');
    }
  });
  it('a changed description is not handled, and an ordinary rage entry is not a triggeredFrenzy', () => {
    setRageTable(rageEntries);
    const item = structuredClone(rows[0].item);
    item.system.description.value += ' changed';
    expect(handlersFor(item, [], undefined, undefined, undefined)).not.toContain('triggeredFrenzy');
    const rage = entries.find((e) => e.name === 'Rage');
    expect(handlersFor(rage.item, [], undefined, undefined, undefined)).not.toContain('triggeredFrenzy');
  });
});

describe('handlersFor with the Fungal Possession table (#1702)', () => {
  const table = validatePossessionTable(JSON.parse(readFileSync(new URL('../data/npc-fungal-possession.json', import.meta.url), 'utf8'))).entries;
  const f = JSON.parse(readFileSync(new URL('./fixtures/npc-fungal-possession-slice.json', import.meta.url), 'utf8')).entries[0];
  const item = { name: f.name, type: 'action', system: f.item.system };
  it('names fungalPossession as the handler of the real text, and of nothing without the table', () => {
    expect(handlersFor(item, [], undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, table)).toContain('fungalPossession');
    expect(handlersFor(item, [])).not.toContain('fungalPossession');
  });
  it('a changed description is not handled', () => {
    const changed = { ...item, system: { ...item.system, description: { value: `${item.system.description.value} changed` } } };
    expect(handlersFor(changed, [], undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, table)).not.toContain('fungalPossession');
  });
});
