import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { executeNpcSelfCandidate } from '../scripts/dungeon-combat.mjs';
import { isUnarmedMeleeStrike } from '../scripts/flurry-of-blows-logic.mjs';
import { rageMarkerRules, validateRageTable, describeRage } from '../scripts/npc-rage.mjs';
import { installRage, cleanupRage, MODULE, eidolonScene, persistentCondition, rageTable } from './helpers/rage-harness.mjs';

// #2260 (owner decision): Scent of Blood's +4 status bonus to damage applies to EVERY unarmed Strike of the eidolon, and to no
// other Strike. Items are real pf2e attack items (Beast Eidolon Horn and Hoof; Hecatinia's Fist; Nayren Allurajix's Longsword;
// the Chelaxian Recruit's Shortbow) embedded in the fixture file.
const fixture = JSON.parse(readFileSync(new URL('./fixtures/npc-rage-strike-items.json', import.meta.url), 'utf8'));
const KEY = 'scent-of-blood|beast-eidolon';
const entry = () => rageTable.find((e) => e.key === KEY);
const clone = (v) => JSON.parse(JSON.stringify(v));

// pf2e 8.7.2 MeleePF2e: `category` is "unarmed" when the item has the unarmed trait, and getRollOptions("item") lists
// item:type, item:trait:<t> and item:category:<c> (verified read-only in pf2e.mjs).
const pf2eItemOptions = (item) => {
  const traits = [...(item.traits ?? item.system.traits.value)];
  const category = item.category ?? (traits.includes('unarmed') ? 'unarmed' : null);
  return new Set([`item:type:${item.type}`, ...traits.map((t) => `item:trait:${t}`), ...(category ? [`item:category:${category}`] : [])]);
};
// A pf2e predicate: a list of strings, all of which must hold.
const holds = (predicate, options) => (predicate ?? []).every((p) => options.has(p));
// The module's marker rules that a damage roll for `item` (domains strike-damage, damage) would apply.
const appliedTo = (rules, options) => rules.filter((r) => r.key === 'FlatModifier' && ['strike-damage', 'damage'].includes(r.selector) && holds(r.predicate, options));
const asLive = (raw) => ({ ...clone(raw), traits: new Set(raw.system.traits.value), category: raw.system.traits.value.includes('unarmed') ? 'unarmed' : null, isMelee: true, getRollOptions() { return pf2eItemOptions(this); } });
const shapes = (name) => [['plain', clone(fixture.items[name].item)], ['live', asLive(fixture.items[name].item)]];

describe('Scent of Blood +4 applies to every unarmed Strike (#2260)', () => {
  const rules = () => rageMarkerRules(entry());
  for (const [name, expectGets] of [['Horn', true], ['Hoof', true], ['Fist', true], ['Longsword', false], ['Shortbow', false]]) {
    for (const [shape, item] of shapes(name)) {
      it(`${name} (${shape}, ${fixture.items[name].actor}): ${expectGets ? 'gets' : 'does not get'} the +4 status damage`, () => {
        const got = appliedTo(rules(), pf2eItemOptions(item));
        if (expectGets) expect(got).toEqual([expect.objectContaining({ type: 'status', value: 4 })]);
        else expect(got).toEqual([]);
        if (item.type === 'melee' && shape === 'plain') expect(isUnarmedMeleeStrike({ item })).toBe(expectGets);
      });
    }
  }
  it('the eidolon\'s own attack items are exactly Horn and Hoof, both unarmed (so the fixture Fist is the non-Horn/Hoof case)', () => {
    const slice = JSON.parse(readFileSync(new URL('./fixtures/npc-rage-slice.json', import.meta.url), 'utf8'));
    expect(slice.entries.find((r) => r.actor === 'Beast Eidolon').melee.map((m) => m.name).sort()).toEqual(['Hoof', 'Horn']);
    for (const n of ['Horn', 'Hoof']) expect(fixture.items[n].item.system.traits.value).toContain('unarmed');
  });
  it('the entry no longer names Horn or Hoof', () => {
    expect(JSON.stringify(entry().modifiers)).not.toMatch(/horn|hoof/);
  });
  it('describeRage states the predicate: unarmed Strikes only', () => {
    expect(describeRage(entry())).toMatch(/\+4 .*unarmed/i);
  });
});

describe('modifier predicate in the table grammar (#2260)', () => {
  const withMods = (modifiers) => ({ ...clone(entry()), modifiers });
  const problems = (e) => validateRageTable({ version: 1, entries: [e] }).problems ?? [];
  const bad = (p) => problems(withMods([{ selector: 'strike-damage', type: 'status', value: 4, predicate: p }])).join(' ');
  it('accepts a list of non-empty strings and none', () => {
    expect(bad(['item:category:unarmed'])).not.toMatch(/predicate/);
    expect(problems(withMods([{ selector: 'strike-damage', type: 'status', value: 4 }])).join(' ')).not.toMatch(/predicate/);
  });
  it('rejects an empty, non-list or non-string predicate', () => {
    for (const p of [[], 'item:category:unarmed', [1], [''], [{ not: 'x' }]]) expect(bad(p), JSON.stringify(p)).toMatch(/predicate/);
  });
  it('the schema allows the predicate field', () => {
    const schema = JSON.parse(readFileSync(new URL('../data/schema/npc-rage-abilities.schema.json', import.meta.url), 'utf8'));
    expect(JSON.stringify(schema.definitions)).toMatch(/"predicate"/);
  });
  it('rageMarkerRules copies the predicate as a fresh array and emits none when absent', () => {
    const e = withMods([{ selector: 'strike-damage', type: 'status', value: 4, predicate: ['item:category:unarmed'] }, { selector: 'ac', type: 'status', value: 1 }]);
    const [a, b] = rageMarkerRules(e).filter((r) => r.key === 'FlatModifier');
    expect(a.predicate).toEqual(['item:category:unarmed']);
    expect(a.predicate).not.toBe(e.modifiers[0].predicate);
    expect('predicate' in b).toBe(false);
  });
});

describe('Scent of Blood marker through the real executor (#2260)', () => {
  let state;
  beforeEach(() => { state = installRage(); });
  afterEach(cleanupRage);
  it('the created marker effect carries the predicated +4 status on strike-damage, applying to Fist and not to Longsword', async () => {
    const s = eidolonScene({ foeFeet: 25, foeConditions: [persistentCondition('bleed')] });
    const res = await executeNpcSelfCandidate(s.combat, s.combatant, { type: 'npcSelf', itemId: s.item.id, family: 'rage', targetId: null });
    expect(res).toMatchObject({ performed: true });
    const marker = s.actor.effects.find((e) => e.flags?.[MODULE]?.rage);
    const rules = marker.system.rules;
    expect(rules).toContainEqual({ key: 'FlatModifier', selector: 'strike-damage', type: 'status', value: 4, predicate: ['item:category:unarmed'], slug: 'module-rage' });
    for (const [name, gets] of [['Horn', true], ['Hoof', true], ['Fist', true], ['Longsword', false], ['Shortbow', false]]) {
      for (const [shape, item] of shapes(name)) expect(appliedTo(rules, pf2eItemOptions(item)).length, `${name} ${shape}`).toBe(gets ? 1 : 0);
    }
  });
});
