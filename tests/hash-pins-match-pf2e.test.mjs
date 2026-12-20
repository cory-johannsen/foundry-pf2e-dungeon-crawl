import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { loadPf2eDescriptionHashes } from '../tools/lib/pf2e-description-hashes.mjs';
import { findHashRows, checkRows } from '../tools/lib/hash-pin-rows.mjs';

// #2197: every descriptionHash row in data/*.json must match a real item of the pinned pf2e packs
// (a pf2e change or rename otherwise leaves a row pinned to text that no longer exists, and the
// table silently stops applying). Locally the test skips without a pinned checkout; under CI it fails.
export const KNOWN_LEGACY_PINS = [
  {
    file: 'data/npc-check-abilities.json',
    hash: '1c98fb1a00239a',
    reason: '#3219: the deliberate second Goblin Song row (check-vs-dc|goblin-song-8-5) pins the pf2e 8.5.0 text; the 8.7.2 text has its own row (check-vs-dc|goblin-song, 098abc6aaace61); #3219 decides whether any creature in the installed packs still carries the 8.5.0 text, else this row and this entry are deleted',
  },
];

const dataDir = new URL('../data/', import.meta.url);
const files = readdirSync(dataDir).filter((f) => f.endsWith('.json')).sort();
const hashes = loadPf2eDescriptionHashes();
const available = hashes.ok;
const inCI = !!process.env.CI;

describe('hash-pinned data rows match the pinned pf2e packs (#2197)', () => {
  it.runIf(!available && inCI)('fails under CI when the pinned pf2e checkout is unusable', () => {
    throw new Error(`#2197: ${hashes.reason}`);
  });
  it.skipIf(available || inCI)('skipped locally: no usable pinned pf2e checkout', () => {});

  it.runIf(available)('every descriptionHash row of every data/*.json matches a real item (or is a reviewed legacy pin)', () => {
    const problems = [];
    let rows = 0;
    for (const f of files) {
      const found = findHashRows(JSON.parse(readFileSync(new URL(f, dataDir), 'utf8')));
      rows += found.length;
      problems.push(...checkRows({ file: `data/${f}`, rows: found, byName: hashes.byName, all: hashes.all, legacy: KNOWN_LEGACY_PINS }));
    }
    expect(rows).toBeGreaterThan(0);
    expect(problems).toEqual([]);
  });
  it.runIf(available)('every KNOWN_LEGACY_PINS file exists and is a data file with a reason', () => {
    for (const l of KNOWN_LEGACY_PINS) {
      expect(files, l.file).toContain(l.file.replace(/^data\//, ''));
      expect(l.reason.length, l.file).toBeGreaterThan(20);
    }
  });
});
