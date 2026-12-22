import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { loadPf2eDescriptionHashes } from '../tools/lib/pf2e-description-hashes.mjs';
import { findHashRows, checkRows } from '../tools/lib/hash-pin-rows.mjs';

// #2197: every descriptionHash row in data/*.json must match a real item of the pinned pf2e packs
// (a pf2e change or rename otherwise leaves a row pinned to text that no longer exists, and the
// table silently stops applying). Locally the test skips without a pinned checkout; under CI it fails.
export const KNOWN_LEGACY_PINS = [
  // #3610: Effect: Distracting Halfling is built by the module (scripts/tumble-through.mjs), so no pf2e item carries its text; the row pins DISTRACTING_HALFLING_TEXT, which tests/incoming-attack-lifecycle.test.mjs checks against this hash.
  { file: 'data/effect-incoming-attack-ends.json', hash: '07e5114639fe12', reason: "a module-built effect: the hash pins the module's own fixed description text (DISTRACTING_HALFLING_TEXT), not a pf2e item" },
  // #3626: Effect: Sythi: Nervous Retreat is built by the module (scripts/ally-move-reactions.mjs); tests/npc-nervous-retreat.test.mjs checks NERVOUS_RETREAT_TEXT against this hash.
  // #3627: Effect: Threatening Dance is built by the module (scripts/module-off-guard-effect.mjs); tests/module-off-guard-effect.test.mjs checks THREATENING_DANCE_TEXT against this hash.
  { file: 'data/effect-incoming-attack-ends.json', hash: '131708ca37eb0c', reason: "a module-built effect: the hash pins the module's own fixed description text (THREATENING_DANCE_TEXT), not a pf2e item" },
  { file: 'data/effect-incoming-attack-ends.json', hash: '1891db2d3d4561', reason: "a module-built effect: the hash pins the module's own fixed description text (NERVOUS_RETREAT_TEXT), not a pf2e item" },
  // #3219: the Goblin Song 8.5.0 row was deleted (no creature in the 8.7.2 packs carries that text); add a pin here only with a reason naming the creature that still carries an older text.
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
