// tests/npc-area-degree.test.mjs
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import { describe, it, expect } from 'vitest';
import { descriptionHash } from '../scripts/npc-prose-table.mjs';
import { validateAreaDegreeTable, areaDegreeEntryFor, areaDegreeOutcome, setAreaDegreeTable, getAreaDegreeTable } from '../scripts/npc-area-degree.mjs';

// #2846: the reviewed table of non-basic area saves with per-degree outcomes (Zogototaru's Thrash), pure part.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const RAW = load('data/npc-area-degree-abilities.json');
const SCHEMA = load('data/schema/npc-area-degree-abilities.schema.json');
const FIXTURE = load('tests/fixtures/npc-area-degree-slice.json').entries[0];
const { entries: TABLE, problems } = validateAreaDegreeTable(RAW);
const text = FIXTURE.item.system.description.value;
const row = () => TABLE[0];

describe("the shipped table and Zogototaru's real Thrash (#2846)", () => {
  it('loads cleanly and validates against the JSON schema', () => {
    expect(problems).toEqual([]);
    expect(TABLE).toHaveLength(1);
    const validate = new Ajv({ allErrors: true, strict: false }).compile(SCHEMA);
    expect(validate(RAW), JSON.stringify(validate.errors)).toBe(true);
  });
  it('matches the real item by name and hash; a changed text, name or an unrelated item matches nothing', () => {
    expect(descriptionHash(text)).toBe('07c98cd5592cb7');
    expect(areaDegreeEntryFor(FIXTURE.item, TABLE)).toBe(row());
    const changed = structuredClone(FIXTURE.item);
    changed.system.description.value = text.replace('4d6[fire]|options:area-damage] damage.', '5d6[fire]|options:area-damage] damage.');
    expect(changed.system.description.value).not.toBe(text);
    expect(areaDegreeEntryFor(changed, TABLE)).toBeNull();
    expect(areaDegreeEntryFor({ ...FIXTURE.item, name: 'Thrash!' }, TABLE)).toBeNull();
    expect(areaDegreeEntryFor(null, TABLE)).toBeNull();
    expect(areaDegreeEntryFor(FIXTURE.item, [])).toBeNull();
  });
  it("carries the item's own save, DC, cone and per-degree numbers (checked against the text)", () => {
    const e = row();
    expect(e).toMatchObject({ cost: 1, save: 'reflex', dc: 29, shape: { areaType: 'cone', distanceFeet: 30 } });
    expect(text).toMatch(/@Template\[cone\|distance:30\]/);
    const check = /@Check\[reflex\|dc:29\|options:([^\]]*)\]/.exec(text);
    expect(check, 'the save is a Reflex DC 29 check').toBeTruthy();
    expect(check[1]).not.toMatch(/basic/); // not basic: the degrees carry their own damage
    expect(FIXTURE.item.system.actions.value).toBe(1);
    const para = (label) => new RegExp(`<strong>${label}</strong>([^<]*(?:<[^/][^>]*>[^<]*)*)`).exec(text)[1];
    expect(para('Critical Success')).toMatch(/No effect/);
    expect(para('Success')).toMatch(/@Damage\[4d6\[fire\]\|/);
    expect(para('Failure')).toMatch(/@Damage\[4d6\[fire\],4d6\[bludgeoning\]\|/);
    expect(para('Failure')).toMatch(/Clumsy 1\}[^]*for 1 round/);
    expect(para('Critical Failure')).toMatch(/@Damage\[6d6\[fire\],6d6\[bludgeoning\]\|/);
    expect(para('Critical Failure')).toMatch(/knocked @UUID\[[^\]]*Prone\]/);
    expect(e.specialNote).toMatch(/F2a/);
    expect(text).toMatch(/Special<\/strong>[^]*F2a[^]*–2 circumstance penalty to their Reflex saves/);
  });
});

describe('areaDegreeOutcome (#2846)', () => {
  const o = (d) => areaDegreeOutcome(row(), d);
  it('critical success: no damage and no condition', () => {
    expect(o('criticalSuccess')).toEqual({ damage: [], conditions: [] });
  });
  it('success: 4d6 fire only', () => {
    expect(o('success')).toEqual({ damage: [{ formula: '4d6', type: 'fire' }], conditions: [] });
  });
  it('failure: 4d6 fire and 4d6 bludgeoning, Clumsy 1 for 1 round', () => {
    expect(o('failure')).toEqual({
      damage: [{ formula: '4d6', type: 'fire' }, { formula: '4d6', type: 'bludgeoning' }],
      conditions: [{ slug: 'clumsy', value: 1, durationSeconds: 6 }],
    });
  });
  it('critical failure: 6d6 fire and 6d6 bludgeoning, knocked Prone', () => {
    expect(o('criticalFailure')).toEqual({
      damage: [{ formula: '6d6', type: 'fire' }, { formula: '6d6', type: 'bludgeoning' }],
      conditions: [{ slug: 'prone', value: null, durationSeconds: null }],
    });
  });
  it('returns copies (a caller cannot corrupt the table) and throws on an unknown degree', () => {
    o('failure').damage.push({ formula: '1d1', type: 'x' });
    expect(o('failure').damage).toHaveLength(2);
    expect(() => o('triumph')).toThrow(/degree/);
    expect(() => o(undefined)).toThrow(/degree/);
  });
});

describe('validateAreaDegreeTable (#2846)', () => {
  const good = () => structuredClone(RAW.entries[0]);
  const run = (...es) => validateAreaDegreeTable({ version: 1, entries: es });
  const bad = (mutate) => { const e = good(); mutate(e); return e; };
  it('accepts the shipped entry', () => {
    expect(run(good()).problems).toEqual([]);
  });
  it('rejects every malformed field with a problem and drops only that entry', () => {
    for (const e of [
      bad((x) => { x.key = 'thrash'; }),
      bad((x) => { x.name = ''; }),
      bad((x) => { x.descriptionHash = 'xyz'; }),
      bad((x) => { x.cost = 0; }),
      bad((x) => { x.cost = 4; }),
      bad((x) => { x.shape = { areaType: 'line', distanceFeet: 30 }; }),
      bad((x) => { x.shape = { areaType: 'cone', distanceFeet: 0 }; }),
      bad((x) => { x.save = 'basic'; }),
      bad((x) => { x.dc = 0; }),
      bad((x) => { delete x.degrees.failure; }),
      bad((x) => { x.degrees.success.damage = [{ formula: 'lots', type: 'fire' }]; }),
      bad((x) => { x.degrees.success.damage = [{ formula: '4d6' }]; }),
      bad((x) => { x.degrees.failure.conditions = [{ slug: '', value: 1, durationSeconds: 6 }]; }),
      bad((x) => { x.degrees.failure.conditions = [{ slug: 'clumsy', value: 0, durationSeconds: 6 }]; }),
      bad((x) => { x.degrees.failure.conditions = [{ slug: 'clumsy', value: 1, durationSeconds: -1 }]; }),
      bad((x) => { x.degrees.success.extra = 1; }),
      bad((x) => { x.degrees.criticalSuccess = { damage: [{ formula: '1d6', type: 'fire' }] }; }), // the text: no effect
      bad((x) => { x.basic = true; }),
      bad((x) => { x.reviewer = ''; }),
      bad((x) => { x.fixture = { name: 'Thrash', cost: 1, descriptionHash: '0'.repeat(14) }; }),
      bad((x) => { x.specialNote = 3; }),
    ]) {
      const r = run(e);
      expect(r.entries, JSON.stringify(e).slice(0, 80)).toHaveLength(0);
      expect(r.problems.length).toBeGreaterThan(0);
    }
  });
  it('a bad entry is dropped and the next good one loads; duplicates are dropped', () => {
    const second = good();
    second.key = 'area-degree|thrash-other';
    const r = run(bad((x) => { x.dc = 0; }), good(), good(), second);
    expect(r.entries.map((e) => e.key)).toEqual(['area-degree|thrash-zogototaru-07c9']);
    expect(r.problems.length).toBeGreaterThanOrEqual(3);
  });
  it('reports a non-table', () => {
    expect(validateAreaDegreeTable(null).problems).toHaveLength(1);
    expect(validateAreaDegreeTable({}).entries).toEqual([]);
  });
});

describe('the set/get table seam (#2846)', () => {
  it('stores and clears the cached table', () => {
    setAreaDegreeTable(TABLE);
    expect(getAreaDegreeTable()).toBe(TABLE);
    setAreaDegreeTable(null);
    expect(getAreaDegreeTable()).toEqual([]);
  });
});
