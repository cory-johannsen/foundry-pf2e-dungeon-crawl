// tests/unleash-psyche.test.mjs
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import { describe, it, expect } from 'vitest';
import { descriptionHash } from '../scripts/npc-prose-table.mjs';
import { validateTriggerTable, matchTriggerEntry } from '../scripts/npc-trigger-abilities.mjs';
import { psycheGate, psycheProblems, buildPsycheEffect, PSYCHE_SLUG, PSYCHE_SPELL_SLUGS } from '../scripts/unleash-psyche.mjs';

// #2845: Tisbah's two Unleash Psyche texts, pure part (table rows, gate, effect).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const RAW = load('data/npc-trigger-abilities.json');
const SCHEMA = load('data/schema/npc-trigger-abilities.schema.json');
const [FOUR, TWO] = load('tests/fixtures/unleash-psyche-slice.json').entries;
const { entries: TABLE, problems } = validateTriggerTable(RAW);
const rowOf = (fx) => matchTriggerEntry(TABLE, fx.item);
const asItem = (fx) => structuredClone(fx.item);

describe('the shipped rows and the real Unleash Psyche items (#2845)', () => {
  it('load cleanly and validate against the JSON schema', () => {
    expect(problems).toEqual([]);
    const validate = new Ajv({ allErrors: true, strict: false }).compile(SCHEMA);
    expect(validate(RAW), JSON.stringify(validate.errors)).toBe(true);
  });
  it('each real item matches exactly its own row by name and hash', () => {
    expect(descriptionHash(FOUR.item.system.description.value)).toBe('092eeb2471e7bf');
    expect(descriptionHash(TWO.item.system.description.value)).toBe('1a26aad1f63f1e');
    expect(rowOf(FOUR).key).toBe('unleash-psyche|tisbah-3-4');
    expect(rowOf(TWO).key).toBe('unleash-psyche|tisbah');
    for (const fx of [FOUR, TWO]) expect(rowOf(fx)).toMatchObject({ trigger: 'turnStart', fixture: { name: 'Unleash Psyche', cost: 0 } });
  });
  it('a changed text drops each row', () => {
    for (const fx of [FOUR, TWO]) {
      const item = asItem(fx);
      item.system.description.value = item.system.description.value.replace(/\+[24] status bonus/, '+9 status bonus');
      expect(item.system.description.value).not.toBe(fx.item.system.description.value);
      expect(matchTriggerEntry(TABLE, item)).toBeNull();
    }
  });
  it("carry the text's own numbers (checked against the real descriptions)", () => {
    const four = rowOf(FOUR).psyche;
    const two = rowOf(TWO).psyche;
    const t4 = FOUR.item.system.description.value;
    const t2 = TWO.item.system.description.value;
    expect(four).toEqual({ bonus: 4, damage: { formula: '2d6', type: 'force', feet: 20, save: { stat: 'reflex', dc: 21 } }, selfCondition: { slug: 'stunned', value: 1 } });
    expect(t4).toMatch(/@Damage\[2d6\[force\]\] damage to all creatures in a @Template\[emanation\|distance:20\] \(@Check\[reflex\|dc:21\] save\)/);
    expect(t4).not.toMatch(/basic/); // the check names no basic save
    expect(t4).toMatch(/Stunned 1/);
    expect(t4).toMatch(/\+4 status bonus to damage when casting telekinetic projectile or telekinetic rend/);
    expect(t4).toMatch(/2 rounds or until Tisbah is @UUID\[[^\]]*Unconscious\]/);
    expect(two).toEqual({ bonus: 2 });
    expect(t2).toMatch(/\+2 status bonus to damage when casting telekinetic projectile or telekinetic rend/);
    expect(t2).not.toMatch(/@Damage|Stunned/);
    for (const t of [t4, t2]) expect(t).toMatch(/starts her turn with half or less Hit Points remaining/);
    for (const fx of [FOUR, TWO]) expect(fx.item.system.actionType.value).toBe('free');
  });
});

describe('psycheGate: half or less Hit Points remaining (#2845)', () => {
  const at = (value, max) => ({ system: { attributes: { hp: { value, max } } } });
  it('holds at exactly half and below, fails above', () => {
    expect(psycheGate(at(50, 100))).toBe(true);
    expect(psycheGate(at(49, 100))).toBe(true);
    expect(psycheGate(at(1, 100))).toBe(true);
    expect(psycheGate(at(51, 100))).toBe(false);
    expect(psycheGate(at(100, 100))).toBe(false);
  });
  it('is half of an odd maximum exactly (not rounded)', () => {
    expect(psycheGate(at(2, 5))).toBe(true); // 2 <= 2.5
    expect(psycheGate(at(3, 5))).toBe(false);
  });
  it('is false for a creature at 0 HP-less maximum, non-numbers and a missing actor', () => {
    expect(psycheGate(at(0, 0))).toBe(false);
    expect(psycheGate(at('50', 100))).toBe(false);
    expect(psycheGate(at(50, undefined))).toBe(false);
    expect(psycheGate(null)).toBe(false);
    expect(psycheGate({})).toBe(false);
  });
});

describe('psycheProblems (#2845)', () => {
  const good = () => structuredClone(RAW.entries.find((e) => e.key === 'unleash-psyche|tisbah-3-4').psyche);
  it('accepts both shipped shapes', () => {
    expect(psycheProblems(good())).toEqual([]);
    expect(psycheProblems({ bonus: 2 })).toEqual([]);
  });
  it('rejects malformed shapes', () => {
    const bad = (m) => { const p = good(); m(p); return psycheProblems(p); };
    for (const p of [
      bad((x) => { x.bonus = 3; }),
      bad((x) => { delete x.bonus; }),
      bad((x) => { x.extra = 1; }),
      bad((x) => { x.damage.formula = 'big'; }),
      bad((x) => { x.damage.type = ''; }),
      bad((x) => { x.damage.feet = 0; }),
      bad((x) => { x.damage.save.stat = 'basic'; }),
      bad((x) => { x.damage.save.dc = 0; }),
      bad((x) => { x.damage.save.basic = true; }), // the text names no basic save
      bad((x) => { x.damage.extra = 1; }),
      bad((x) => { x.selfCondition.slug = ''; }),
      bad((x) => { x.selfCondition.value = 0; }),
    ]) expect(p.length).toBeGreaterThan(0);
    expect(psycheProblems(null).length).toBeGreaterThan(0);
  });
  it('a row with a malformed psyche is dropped by the table validator, a non-turnStart psyche row too', () => {
    const e = structuredClone(RAW.entries.find((x) => x.key === 'unleash-psyche|tisbah'));
    e.psyche = { bonus: 7 };
    expect(validateTriggerTable({ version: 1, entries: [e] }).entries).toEqual([]);
    const f = structuredClone(RAW.entries.find((x) => x.key === 'unleash-psyche|tisbah'));
    f.trigger = 'ownDamageDealt';
    expect(validateTriggerTable({ version: 1, entries: [f] }).entries).toEqual([]);
  });
});

describe('buildPsycheEffect (#2845)', () => {
  const entry = rowOf(FOUR);
  const item = { name: 'Unleash Psyche', uuid: 'Actor.t1.Item.up' };
  it('is a 2-round turn-start effect with the two spell-damage modifiers', () => {
    const e = buildPsycheEffect(entry, item);
    expect(e).toMatchObject({ type: 'effect', name: 'Effect: Unleash Psyche', system: { slug: PSYCHE_SLUG, duration: { value: 2, unit: 'rounds', expiry: 'turn-start', sustained: false } } });
    expect(e.system.rules).toHaveLength(2);
    expect(e.system.rules.map((r) => r.predicate)).toEqual([[`item:slug:${PSYCHE_SPELL_SLUGS[0]}`], [`item:slug:${PSYCHE_SPELL_SLUGS[1]}`]]);
    for (const r of e.system.rules) expect(r).toMatchObject({ key: 'FlatModifier', selector: 'spell-damage', type: 'status', value: 4 });
    expect(PSYCHE_SPELL_SLUGS).toEqual(['telekinetic-projectile', 'telekinetic-rend']);
    expect(e.flags['pf2e-dungeon-crawl']).toMatchObject({ endsWhenUnconscious: true, unleashPsyche: true });
  });
  it('carries +2 for the level 2 row', () => {
    const e = buildPsycheEffect(rowOf(TWO), item);
    expect(e.system.rules.map((r) => r.value)).toEqual([2, 2]);
  });
});
