import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import { describe, it, expect } from 'vitest';
import { descriptionHash } from '../scripts/npc-prose-table.mjs';
import { validateBasicBurstTable, burstFeetFor, basicBurstEntryFor, SQUARES_PER_SEGMENT } from '../scripts/npc-basic-burst.mjs';
import { parseBurstAbility, classify, auditBasicBursts } from '../tools/audit-basic-burst-saves.mjs';

// #3648: "reduced to 8 or fewer squares" is 2 segments (Troop Defenses glossary: a segment is 4 squares). The row may say squares; the loader reads segments.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const RAW = load('data/npc-basic-burst-saves.json');
const SCHEMA = load('data/schema/npc-basic-burst-saves.schema.json');
const SLICE = load('tests/fixtures/npc-basic-burst-slice.json').entries;
const { entries: TABLE, problems } = validateBasicBurstTable(RAW);
const html = (actor, name) => SLICE.find((e) => e.actor === actor && e.name === name).item.system.description.value;
const itemOf = (actor, name) => structuredClone(SLICE.find((e) => e.actor === actor && e.name === name).item);
const row = (burst) => ({ ...structuredClone(TABLE[0]), burst });
const check = (burst) => validateBasicBurstTable({ entries: [row(burst)] });

describe('the squares threshold (#3648)', () => {
  it('a squares threshold loads as segments (8 squares = 2, 12 = 3, 4 = 1)', () => {
    expect(SQUARES_PER_SEGMENT).toBe(4);
    for (const [sq, seg] of [[8, 2], [12, 3], [4, 1]]) {
      const out = check([{ feet: 10 }, { feet: 5, whenSquaresAtMost: sq }]);
      expect(out.problems).toEqual([]);
      expect(out.entries[0].burst).toEqual([{ feet: 10 }, { feet: 5, whenSegmentsAtMost: seg }]);
    }
  });
  it.each([[6], [0], [-4], ['8'], [8.5], [2]])('rejects whenSquaresAtMost %s', (v) => {
    const out = check([{ feet: 10 }, { feet: 5, whenSquaresAtMost: v }]);
    expect(out.entries).toEqual([]);
    expect(out.problems.join('\n')).toMatch(/whenSquaresAtMost must be a positive multiple of 4/);
  });
  it('both spellings on one entry, or the same threshold across two entries, are rejected', () => {
    expect(check([{ feet: 10 }, { feet: 5, whenSquaresAtMost: 8, whenSegmentsAtMost: 2 }]).problems.join()).toMatch(/give one/);
    expect(check([{ feet: 10 }, { feet: 5, whenSquaresAtMost: 8 }, { feet: 7, whenSegmentsAtMost: 2 }]).problems.join()).toMatch(/duplicate/);
  });
  it('the schema agrees with the validator', () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(SCHEMA);
    expect(validate(RAW), JSON.stringify(validate.errors)).toBe(true);
    for (const v of [6, 0, 'x']) {
      const raw = structuredClone(RAW);
      raw.entries[0].burst = [{ feet: 10 }, { feet: 5, whenSquaresAtMost: v }];
      expect(validate(raw)).toBe(false);
    }
  });
  it('burstFeetFor of a normalised row: 10 at 4 and 3 segments, 5 at 2 and 1, 10 when unreadable', () => {
    const r = check([{ feet: 10 }, { feet: 5, whenSquaresAtMost: 8 }]).entries[0];
    expect([4, 3, 2, 1, NaN, null, undefined].map((s) => burstFeetFor(r, s))).toEqual([10, 10, 5, 5, 10, 10, 10]);
  });
});

describe('the audit reads the squares wording (#3648)', () => {
  it('Terra-Cotta Garrison: Aim as One is covered, 8 squares = 2 segments', () => {
    const p = parseBurstAbility(html('Terra-Cotta Garrison', 'Aim as One'));
    expect(p.segmentShrink).toEqual({ feet: 5, whenSegmentsAtMost: 2 });
    expect(classify(p)).toEqual({ covered: true, reason: null });
  });
  it('the "this decreases" wording (no "area") reads too; 4 squares is 1 segment; 6 squares is not read and stays uncovered', () => {
    const base = html('Nightmarchers', 'Missile Volley') ?? '';
    expect(classify(parseBurstAbility(base)).covered).toBe(true);
    const t = html('Terra-Cotta Garrison', 'Aim as One');
    expect(parseBurstAbility(t.replace('8 or fewer', '4 or fewer')).segmentShrink).toEqual({ feet: 5, whenSegmentsAtMost: 1 });
    const six = parseBurstAbility(t.replace('8 or fewer', '6 or fewer'));
    expect(six.segmentShrink).toBeNull();
    expect(classify(six).covered).toBe(false);
  });
  it('Seiya! Soiya! reads 8 squares as 2 segments and its two damage lines are one application (#3651)', () => {
    const p = parseBurstAbility(html('Dancing Night Parade', 'Seiya! Soiya!'));
    expect(p.segmentShrink).toEqual({ feet: 5, whenSegmentsAtMost: 2 });
    expect(classify(p)).toEqual({ covered: true, reason: null });
    expect(RAW.entries.find((r) => r.name === 'Seiya! Soiya!').burst).toEqual([{ feet: 5, whenSquaresAtMost: 8 }, { feet: 10 }]);
  });
  it('an extra rider sentence keeps an 8-squares text uncovered', () => {
    const t = html('Terra-Cotta Garrison', 'Aim as One') + '<p>Creatures that fail are also blinded.</p>';
    expect(classify(parseBurstAbility(t)).covered).toBe(false);
  });
});

describe('the 13 rows (#3648)', () => {
  const NAMES = { 'Seiya! Soiya!': 1, 'Aim as One': 2, 'Bolt Barrage': 1, 'Cosmic Explosion': 1, 'Fire Crossbows!': 3, 'Hurl Axes': 1, 'Missile Volley': 1, 'Rain of Knives': 1, 'Rain of Seeds': 1, 'Rain of Splinters': 1, 'Seed Volley': 1 };
  it('the shipped table has them, loads cleanly, and has no duplicate name|hash', () => {
    expect(problems).toEqual([]);
    for (const [name, n] of Object.entries(NAMES)) expect(TABLE.filter((r) => r.name === name), name).toHaveLength(n);
    expect(new Set(TABLE.map((r) => `${r.name}|${r.descriptionHash}`)).size).toBe(TABLE.length);
    expect(Object.values(NAMES).reduce((a, b) => a + b, 0)).toBe(14); // the 13 of #3648 and Seiya! Soiya! (#3651)
  });
  it('every row spells the shrink in squares (8) and its hash equals the real pack text', () => {
    for (const name of Object.keys(NAMES)) for (const r of RAW.entries.filter((e) => e.name === name)) {
      expect(r.burst, name).toEqual([{ feet: 5, whenSquaresAtMost: 8 }, { feet: 10 }]);
      const e = SLICE.find((x) => x.name === name && x.descriptionHash === r.descriptionHash);
      expect(descriptionHash(e.item.system.description.value)).toBe(r.descriptionHash);
    }
  });
  it.each([['Leshy Mob', 'Rain of Seeds'], ['Terra-Cotta Garrison', 'Aim as One'], ['Gorumite Infantry', 'Fire Crossbows!']])('%s: %s bursts 10 ft at 4 and 3 segments, 5 ft at 2, 10 when unreadable', (actor, name) => {
    const r = basicBurstEntryFor(itemOf(actor, name), TABLE);
    expect(r).toBeTruthy();
    expect([4, 3, 2, 1, NaN].map((s) => burstFeetFor(r, s))).toEqual([10, 10, 5, 5, 10]);
  });
  it('a changed pack text disables its row', () => {
    const item = itemOf('Leshy Mob', 'Rain of Seeds');
    item.system.description.value = item.system.description.value.replace('60 feet', '70 feet');
    expect(basicBurstEntryFor(item, TABLE)).toBeNull();
  });
  it('the audit reports exactly these texts as the squares-shrink ones', () => {
    const actors = SLICE.map((e) => ({ name: e.actor, items: [e.item] }));
    const squares = auditBasicBursts(actors).filter((r) => r.covered && /squares/.test(html(r.creature, r.ability)));
    expect(squares.map((r) => r.ability).sort()).toEqual(Object.entries(NAMES).flatMap(([n, c]) => Array(c).fill(n)).sort());
  });
});
