import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import { descriptionHash } from '../scripts/npc-prose-table.mjs';
import { validateInhabitTable, inhabitEntryFor, getInhabitTable, setInhabitTable } from '../scripts/inhabit-body.mjs';

// #1674: the reviewed Inhabit / Abandon table, pinned per item by descriptionHash.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const slice = load('tests/fixtures/npc-inhabit-slice.json');
const raw = load('data/npc-inhabit-body.json');
const { entries, problems } = validateInhabitTable(raw);
const asItem = (item, desc = item.system.description.value) => ({ type: 'action', name: item.name, system: { ...item.system, description: { value: desc } } });

describe('the shipped table', () => {
  it('validates with no problems and holds three inhabit and three abandon entries', () => {
    expect(problems).toEqual([]);
    expect(entries.filter((e) => e.ability === 'inhabit')).toHaveLength(3);
    expect(entries.filter((e) => e.ability === 'abandon')).toHaveLength(3);
  });
  it('conforms to its JSON schema', () => {
    const validate = new Ajv({ allErrors: true }).compile(load('data/schema/npc-inhabit-body.schema.json'));
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
  });
  it('every entry hash equals a real item hash', () => {
    for (const e of entries) {
      const real = slice.creatures.filter((c) => c[e.ability].descriptionHash === e.descriptionHash);
      expect(real.length, e.key).toBeGreaterThan(0);
      expect(descriptionHash(real[0][e.ability].item.system.description.value)).toBe(e.descriptionHash);
    }
  });
  it('the numbers match the real texts: heal from the @Damage enricher, age from the text, strike from the creature', () => {
    for (const c of slice.creatures) {
      const ab = inhabitEntryFor(asItem(c.abandon.item), entries);
      const heal = Number(/@Damage\[(\d+)\[healing\]\]/.exec(c.abandon.item.system.description.value)[1]);
      expect(ab.heal, c.actor).toBe(heal);
      const inh = inhabitEntryFor(asItem(c.inhabit.item), entries);
      expect(c.strikes, c.actor).toContain(inh.dropStrike);
      const text = c.inhabit.item.system.description.value;
      expect(inh.maxAgeSeconds, c.actor).toBe(/no more than 1 week/.test(text) ? 604800 : null);
      expect(inh.kind).toBe(/Centaur/.test(inh.name) ? 'centaur' : 'body');
      const option = c.inhabit.item.system.rules.find((r) => r.key === 'RollOption').option;
      expect(inh.option).toBe(option);
    }
  });
});

describe('matching real items', () => {
  it.each(slice.creatures.map((c) => [c.actor, c]))('%s: Inhabit and Abandon each match exactly one entry; a one-word change matches none', (_n, c) => {
    for (const which of ['inhabit', 'abandon']) {
      const item = c[which].item;
      const hits = entries.filter((e) => e.name === item.name && e.descriptionHash === c[which].descriptionHash);
      expect(hits).toHaveLength(1);
      expect(inhabitEntryFor(asItem(item), entries)).toBe(hits[0]);
      expect(inhabitEntryFor(asItem(item, `${item.system.description.value} Extra.`), entries)).toBeNull();
      expect(inhabitEntryFor({ ...asItem(item), name: 'Other' }, entries)).toBeNull();
    }
  });
  it('the cache seam round trips', () => {
    setInhabitTable(entries);
    expect(getInhabitTable()).toBe(entries);
    setInhabitTable(null);
    expect(getInhabitTable()).toEqual([]);
  });
});
