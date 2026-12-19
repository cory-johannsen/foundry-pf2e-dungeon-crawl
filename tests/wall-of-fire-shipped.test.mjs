import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import Ajv from 'ajv';
import { validateWallTable } from '../scripts/wall-of-fire.mjs';
import { descriptionHash } from '../scripts/npc-prose-table.mjs';
import { checkPf2eDataDir } from '../tools/lib/pf2e-data-dir.mjs';

// #1991: the shipped row is the reviewed table the AI Wall of Fire reads; its pin is the real pf2e 8.7.2 spell text.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const RAW = load('data/npc-wall-of-fire-table.json');
const FIXTURE = load('tests/fixtures/wall-of-fire-real.json');
const data = checkPf2eDataDir();

describe('the shipped Wall of Fire table', () => {
  it('validates with no problems, has one entry and matches the shipped schema', () => {
    const { entries, problems } = validateWallTable(RAW);
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(1);
    const validate = new Ajv({ allErrors: true }).compile(load('data/schema/npc-wall-of-fire-table.schema.json'));
    expect(validate(RAW), JSON.stringify(validate.errors)).toBe(true);
  });
  it("the entry's fixture equals its own name and hash", () => {
    const [e] = RAW.entries;
    expect(e.fixture).toEqual({ name: e.name, descriptionHash: e.descriptionHash });
  });
  it('the pinned hash is the hash of the real spell text (the committed copy of the pack item)', () => {
    expect(RAW.entries[0].descriptionHash).toBe(descriptionHash(FIXTURE.system.description.value));
    expect(RAW.entries[0].name).toBe(FIXTURE.name);
  });
  it('the row says what the pack text says: 4d6 fire, +1d6 per rank, 3 actions, 120 feet, 1 minute, no save, no area', () => {
    const s = FIXTURE.system;
    const [e] = RAW.entries;
    expect(s.time.value).toBe(String(e.cost));
    expect(s.range.value).toBe(`${e.rangeFeet} feet`);
    expect(s.duration).toEqual({ value: '1 minute', sustained: false });
    expect(e.durationSeconds).toBe(60);
    expect(s.damage['0']).toMatchObject({ formula: e.damage.formula, type: e.damage.type });
    expect(s.heightening).toMatchObject({ type: 'interval', interval: 1, damage: { '0': e.damage.perRank } });
    expect(s.defense).toBeNull();
    expect(e.save).toBeNull();
    expect(s.area).toBeNull();
    const text = s.description.value;
    expect(text).toMatch(/5-foot-thick wall of flame in a straight line up to 60 feet long and 10 feet high/);
    expect(text).toMatch(/crosses the wall or is occupying the wall's area at the start of its turn takes 4d6 fire damage/);
  });
  it.runIf(data.ok)('the pack item itself (not just the committed copy) still carries the pinned text', () => {
    const pack = JSON.parse(readFileSync(`${data.packsDir}/spells/spells/rank-4/wall-of-fire.json`, 'utf8'));
    expect(descriptionHash(pack.system.description.value)).toBe(RAW.entries[0].descriptionHash);
  });
});
