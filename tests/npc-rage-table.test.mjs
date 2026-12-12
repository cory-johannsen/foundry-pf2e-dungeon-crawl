import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { validateRageTable, rageEntryFor, LEFT_OUT_RAGE, RAGE_ABILITY_NAMES, rageMarkerRules } from '../scripts/npc-rage.mjs';
import { descriptionHash } from '../scripts/npc-prose-table.mjs';

// #1668: the reviewed rage table, pinned to the real item texts.
const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const raw = read('../data/npc-rage-abilities.json');
const { entries, problems } = validateRageTable(raw);
const slice = read('./fixtures/npc-rage-slice.json').entries;
const allSelf = read('./fixtures/npc-self-ability-slice.json').entries;
const hashOf = (item) => descriptionHash(item.system.description.value);

describe('the shipped table', () => {
  it('validates with no problems and one entry per distinct accepted text (24 rage family + 5 triggered frenzies, #1669)', () => {
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(29);
    expect(new Set(entries.map((e) => e.key)).size).toBe(29);
  });
  it('every entry states who reviewed it against the real item', () => {
    for (const e of entries) expect(e.reviewer, e.key).toMatch(/real pf2e item/);
  });
  it('every entry has marker rules unless it is the temp-HP-only Renewed Vigor', () => {
    for (const e of entries) {
      const rules = rageMarkerRules(e);
      if (e.startsRage) expect(rules.length, e.key).toBeGreaterThan(0);
      else expect(rules, e.key).toEqual([]);
    }
    expect(entries.filter((e) => !e.startsRage).map((e) => e.name)).toEqual(['Renewed Vigor']);
  });
  it('matches the schema file field for field (every entry key is a schema property)', () => {
    const schema = read('../data/schema/npc-rage-abilities.schema.json');
    const props = Object.keys(schema.definitions.entry.properties);
    for (const e of entries) for (const k of Object.keys(e)) expect(props, `${e.key}.${k}`).toContain(k);
    for (const k of schema.definitions.entry.required) for (const e of entries) expect(e, `${e.key}.${k}`).toHaveProperty(k);
  });
});

describe('hash pins', () => {
  it('every slice item matches exactly one entry', () => {
    expect(slice).toHaveLength(29);
    for (const row of slice) {
      const hits = entries.filter((e) => e.name === row.name && e.descriptionHash === hashOf(row.item));
      expect(hits, `${row.actor}: ${row.name}`).toHaveLength(1);
      expect(rageEntryFor(row.item, entries)).toBe(hits[0]);
    }
  });
  it('a one-word text change matches no entry', () => {
    for (const row of slice) {
      const changed = { ...row.item, system: { ...row.item.system, description: { value: row.item.system.description.value.replace(/\b(minute|rage|frenzy|gains)\b/, 'moment') } } };
      expect(rageEntryFor(changed, entries), `${row.actor}: ${row.name}`).toBeNull();
    }
  });
});

describe('completeness', () => {
  it('every rage-family row of the self-ability slice has an entry or a recorded left-out reason', () => {
    const family = allSelf.filter((r) => RAGE_ABILITY_NAMES.includes(r.name));
    expect(family.length).toBeGreaterThanOrEqual(30);
    const unaccounted = [];
    for (const r of family) {
      const hash = hashOf(r.item);
      const entry = entries.find((e) => e.name === r.name && e.descriptionHash === hash);
      const out = LEFT_OUT_RAGE.find((x) => x.name === r.name && x.actor === r.actor && x.descriptionHash === hash);
      if (!entry && !out) unaccounted.push(`${r.actor}: ${r.name}`);
      if (entry && out) unaccounted.push(`both: ${r.actor}: ${r.name}`);
    }
    expect(unaccounted).toEqual([]);
  });
  it('the left-out abilities have no entry and each names its missing mechanic and owner', () => {
    expect(LEFT_OUT_RAGE.map((x) => x.name).sort()).toEqual(['Drunken Rage', 'Fanatical Frenzy', 'Fanatical Frenzy', 'Fanatical Frenzy', 'Fanatical Frenzy', 'Scent of Blood']);
    for (const x of LEFT_OUT_RAGE) {
      expect(x.owner, x.name).toBe(1586);
      expect(x.reason.length, x.name).toBeGreaterThan(15);
      expect(entries.some((e) => e.name === x.name && e.descriptionHash === x.descriptionHash), `${x.actor}: ${x.name}`).toBe(false);
    }
    expect(entries.map((e) => e.name)).not.toContain('Fanatical Frenzy');
    expect(entries.map((e) => e.name)).not.toContain('Scent of Blood');
    // the Drunkard's Drunken Rage ("is drunk") is left out; the Drunken Brawler's is an entry
    expect(entries.filter((e) => e.name === 'Drunken Rage').map((e) => e.key)).toEqual(['drunken-rage|drunken-brawler']);
  });
  it('Blood Frenzy, Poison Frenzy (#1669) and Bully\'s Rage (#1586) are not in the family', () => {
    for (const n of ['Blood Frenzy', 'Poison Frenzy', "Bully's Rage"]) expect(RAGE_ABILITY_NAMES).not.toContain(n);
  });
});

// #1668 (live check on 0.134.18): the fixtures are older pf2e text (8.5.0), so a row's hash could pass every fixture
// test and still match no installed item. Every row's name and hash must be found on a real item in the pinned pf2e
// packs (this needs the data checkout; it is skipped without one).
const PACKS = process.env.PF2E_DATA_PACKS_DIR ?? `${process.env.HOME}/pf2e-data/packs/pf2e`;
describe.skipIf(!existsSync(PACKS))('every row matches a real pf2e item (pf2e data)', () => {
  const names = new Set(entries.map((e) => e.name));
  const seen = new Map();
  for (const pack of readdirSync(PACKS)) {
    let files;
    try { files = readdirSync(`${PACKS}/${pack}`, { recursive: true }).filter((f) => f.endsWith('.json')); } catch { continue; }
    for (const f of files) {
      const text = readFileSync(`${PACKS}/${pack}/${f}`, 'utf8');
      if (![...names].some((n) => text.includes(`"name": ${JSON.stringify(n)}`))) continue;
      let j; try { j = JSON.parse(text); } catch { continue; }
      for (const it of j.items ?? []) {
        if (!names.has(it.name)) continue;
        const set = seen.get(it.name) ?? new Set();
        set.add(hashOf(it));
        seen.set(it.name, set);
      }
    }
  }
  it('finds every entry\'s descriptionHash on an item of the same name', () => {
    expect(entries.filter((e) => !seen.get(e.name)?.has(e.descriptionHash)).map((e) => `${e.key} ${e.descriptionHash}`)).toEqual([]);
  });
});
