import { readFileSync } from 'node:fs';
import { describe, it, expect, afterEach, vi } from 'vitest';
import Ajv from 'ajv';
import {
  validateSmokeTable, loadSmokeTable, setSmokeTable, getSmokeTable, smokeEntryFor, coneContains, coneFromPlacement, buildSmokeRecord, buildConeRegionData,
} from '../scripts/smoke-cone.mjs';
import { descriptionHash } from '../scripts/npc-prose-table.mjs';
import { checkPf2eDataDir } from '../tools/lib/pf2e-data-dir.mjs';

// #2418: the pure half of the Tor Linnorm's smoke. The item is the verbatim pf2e 8.7.2 Tor Linnorm action (committed fixture), and, where the
// pf2e data checkout is present, the pack's own item.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const RAW = load('data/npc-smoke-cones.json');
const REAL = load('tests/fixtures/pyroclastic-breath-real.json').items;
const torItem = () => structuredClone(REAL.find((r) => r.actor === 'Tor Linnorm').item);
const magmaItem = () => structuredClone(REAL.find((r) => r.actor === 'Magma Dragon (Adult)').item);
const { entries } = validateSmokeTable(RAW);
const data = checkPf2eDataDir();

afterEach(() => setSmokeTable(null));

describe('the reviewed table', () => {
  it('loads with no problems and matches the shipped schema', () => {
    const { entries: e, problems } = validateSmokeTable(RAW);
    expect(problems).toEqual([]);
    expect(e).toHaveLength(1);
    const ajv = new Ajv({ allErrors: true });
    const validate = ajv.compile(load('data/schema/npc-smoke-cones.schema.json'));
    expect(validate(RAW), JSON.stringify(validate.errors)).toBe(true);
  });
  it('matches the real Tor Linnorm item and only it', () => {
    setSmokeTable(entries);
    expect(smokeEntryFor(torItem())?.key).toBe('smoke-cone|pyroclastic-breath-tor-linnorm-0059');
    expect(smokeEntryFor(magmaItem())).toBeNull(); // the Magma Dragons' text has no smoke
  });
  it('a changed description drops the entry (the pin)', () => {
    setSmokeTable(entries);
    const item = torItem();
    item.system.description.value = item.system.description.value.replace('10d6', '11d6');
    expect(smokeEntryFor(item)).toBeNull();
  });
  it('the pinned hash is the real item text hash', () => {
    expect(entries[0].descriptionHash).toBe(descriptionHash(torItem().system.description.value));
  });
  it.runIf(data.ok)('the pack item (not just the committed fixture) still carries the pinned text', () => {
    const pack = JSON.parse(readFileSync(`${data.packsDir}/pathfinder-monster-core/tor-linnorm.json`, 'utf8'));
    const item = pack.items.find((i) => i.name === 'Pyroclastic Breath');
    expect(descriptionHash(item.system.description.value)).toBe(entries[0].descriptionHash);
    expect(item.system.actions.value).toBe(2);
    expect(item.system.traits.value).toEqual(['fire', 'primal']);
  });
  it('rejects malformed rows, keeping the rest', () => {
    const bad = structuredClone(RAW.entries[0]);
    bad.key = 'smoke-cone|other';
    bad.smoke.damage = 'lots';
    const dup = structuredClone(RAW.entries[0]);
    const { entries: e, problems } = validateSmokeTable({ entries: [bad, RAW.entries[0], dup] });
    expect(e).toHaveLength(1);
    expect(problems.join('\n')).toMatch(/damage must be dice/);
    expect(problems.join('\n')).toMatch(/duplicate key/);
    expect(validateSmokeTable(null).problems).toHaveLength(1);
  });
  it('getSmokeTable is empty before the table is loaded', () => {
    expect(getSmokeTable()).toEqual([]);
  });
});

describe('coneContains', () => {
  const cone = { x: 50, y: 150, radius: 1200, angle: 90, rotation: 0 };
  it('is true inside, at the edges and at the origin, false outside', () => {
    expect(coneContains(cone, { x: 550, y: 150 })).toBe(true);
    expect(coneContains(cone, { x: 50 + 1200, y: 150 })).toBe(true); // the far edge
    expect(coneContains(cone, { x: 50 + 1201, y: 150 })).toBe(false);
    expect(coneContains(cone, { x: 550, y: 150 + 500 })).toBe(true); // exactly 45 degrees
    expect(coneContains(cone, { x: 550, y: 150 + 501 })).toBe(false);
    expect(coneContains(cone, { x: 50, y: 150 })).toBe(true);
    expect(coneContains(cone, { x: 50, y: 250 })).toBe(false); // 90 degrees off
    expect(coneContains(cone, { x: -400, y: 150 })).toBe(false); // behind
  });
  it('follows the rotation, across the 180 degree wrap', () => {
    const west = { ...cone, rotation: 180 };
    expect(coneContains(west, { x: -400, y: 160 })).toBe(true);
    expect(coneContains(west, { x: -400, y: 140 })).toBe(true);
    expect(coneContains(west, { x: 550, y: 150 })).toBe(false);
    expect(coneContains({ ...cone, rotation: -180 }, { x: -400, y: 160 })).toBe(true);
  });
  it('is false for unreadable data', () => {
    expect(coneContains(null, { x: 1, y: 1 })).toBe(false);
    expect(coneContains(cone, null)).toBe(false);
    expect(coneContains({ ...cone, radius: undefined }, { x: 1, y: 1 })).toBe(false);
    expect(coneContains(cone, { x: NaN, y: 1 })).toBe(false);
  });
});

describe('the record and the Region data', () => {
  const entry = entries[0];
  it('coneFromPlacement aims from the origin towards the creature, 60 feet', () => {
    expect(coneFromPlacement(entry, { x: 50, y: 150 }, { x: 250, y: 350 }, 100)).toEqual({ x: 50, y: 150, radius: 1200, angle: 90, rotation: 45 });
    expect(coneFromPlacement(entry, { x: 50, y: 150 }, null, 100)).toBeNull();
  });
  it('buildSmokeRecord carries the 60-second end, the combat end and the DCs', () => {
    const rec = buildSmokeRecord(entry, { id: 'npc' }, { id: 'b1', name: 'Pyroclastic Breath' }, 1000, 'key');
    expect(rec.spellRegion).toEqual({ castKey: 'key', expiresAtWorldTime: 1060, endsWithCombat: true });
    expect(rec.smoke).toEqual({ sourceCombatantId: 'npc', itemId: 'b1', itemName: 'Pyroclastic Breath', dcReflex: 46, dcFortitude: 44, damage: '10d6', type: 'fire', blindSeconds: 60, blastDone: false, insideSince: {} });
  });
  it('buildConeRegionData: a native cone shape (an Array of shapes) and the module flags; the record is copied, not shared', () => {
    const rec = buildSmokeRecord(entry, { id: 'npc' }, { id: 'b1', name: 'Pyroclastic Breath' }, 0, 'k');
    const data = buildConeRegionData({ cone: { x: 1, y: 2, radius: 3, angle: 90, rotation: 10 }, record: rec, name: 'n' });
    expect(Array.isArray(data.shapes)).toBe(true);
    expect(data.shapes[0]).toMatchObject({ type: 'cone', x: 1, y: 2, radius: 3, angle: 90, rotation: 10 });
    expect(data.flags['pf2e-dungeon-crawl'].spellRegion.castKey).toBe('k');
    data.flags['pf2e-dungeon-crawl'].smoke.insideSince.x = 1;
    expect(rec.smoke.insideSince).toEqual({});
  });
});

describe('loadSmokeTable', () => {
  it('fetches and validates the shipped table once, and caches it', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => RAW }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await loadSmokeTable()).toHaveLength(1);
    expect(await loadSmokeTable()).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('modules/pf2e-dungeon-crawl/data/npc-smoke-cones.json');
    expect(getSmokeTable()).toHaveLength(1);
    vi.unstubAllGlobals();
  });
  it('a failed load yields no entries and is not cached', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500 })));
    expect(await loadSmokeTable()).toEqual([]);
    expect(getSmokeTable()).toEqual([]);
    vi.unstubAllGlobals();
  });
});
