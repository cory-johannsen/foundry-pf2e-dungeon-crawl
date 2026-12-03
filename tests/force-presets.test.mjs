import { describe, it, expect, vi } from 'vitest';
import {
  readLibrary,
  savePreset,
  renamePreset,
  deletePreset,
  replaceForces,
  appendForces,
} from '../scripts/force-presets.mjs';
import { defaultForce, normalizeForce } from '../scripts/encounter-forces-dialog.mjs';

const EMPTY = { version: 1, presets: [] };
let n = 0;
const makeId = () => `id${++n}`;
const troll = { pack: 'pf2e.pathfinder-monster-core', id: 'abc', name: 'Troll', level: 5, count: 2 };

/** A force exercising EVERY current field (#1222 pinned, #1226 tier, #1225 retaliation, ...). */
const fullForce = (id, over = {}) => ({
  id,
  name: 'Undead',
  hostility: 'all',
  retaliation: 'attackerOnly',
  share: 60,
  tier: 'severe',
  filters: {
    traits: ['undead'],
    excludeTraits: ['incorporeal'],
    levelOffsetMin: -1,
    levelOffsetMax: 2,
    rarity: 'uncommon',
    environments: ['forest'],
  },
  placement: { mode: 'nearParty' },
  pinned: [troll],
  ...over,
});

describe('readLibrary', () => {
  it.each([undefined, null, 'x', 5, [], { version: 2, presets: [] }, { version: 1, presets: 'no' }])(
    'reads %j as an empty library',
    (raw) => {
      expect(readLibrary(raw)).toEqual(EMPTY);
    },
  );
  it('skips a malformed preset, logs, keeps the rest', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const lib = readLibrary({
      version: 1,
      presets: [
        { id: 'a', name: 'Good', forces: [defaultForce(0)] },
        { id: 'b', name: 'Bad', forces: 'x' },
        null,
        { id: 'c', name: '  ', forces: [] },
        { name: 'NoId', forces: [] },
        { id: 'd', name: 'Fine', forces: [] },
      ],
    });
    expect(lib.presets.map((p) => p.name)).toEqual(['Good', 'Fine']);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
  it('normalizes stored forces (unknown fields dropped, defaults fill missing ones)', () => {
    const lib = readLibrary({
      version: 1,
      presets: [{ id: 'a', name: 'Old', forces: [{ id: 'f1', name: 'Orcs', share: 100, bogus: 1 }] }],
    });
    const f = lib.presets[0].forces[0];
    expect(f.bogus).toBeUndefined();
    expect(f.tier).toBe('moderate');
    expect(f.retaliation).toBe('force');
    expect(f.pinned).toEqual([]);
    expect(f.hostility).toBe('players');
    expect(f).toEqual({ ...defaultForce(0), name: 'Orcs' });
  });
  it('a preset predating the share field gets an equal split', () => {
    const lib = readLibrary({
      version: 1,
      presets: [{ id: 'a', name: 'Old', forces: [{ name: 'A' }, { name: 'B' }, { name: 'C' }] }],
    });
    expect(lib.presets[0].forces.map((f) => f.share)).toEqual([34, 33, 33]);
    expect(lib.presets[0].forces.map((f) => f.id)).toEqual(['f1', 'f2', 'f3']);
  });
});

describe('savePreset', () => {
  it('saves a new preset with a trimmed name and a generated id', () => {
    const { library, status } = savePreset(EMPTY, '  Undead  ', [fullForce('f1', { share: 100 })], { makeId });
    expect(status).toBe('saved');
    expect(library.presets).toHaveLength(1);
    expect(library.presets[0].name).toBe('Undead');
    expect(library.presets[0].id).toBeTruthy();
  });
  it('generates an id without an injected makeId', () => {
    const a = savePreset(EMPTY, 'A', [], {}).library.presets[0].id;
    const b = savePreset(EMPTY, 'A', [], {}).library.presets[0].id;
    expect(typeof a).toBe('string');
    expect(a).not.toBe(b);
  });
  it('rejects empty and non-string names and non-array forces', () => {
    expect(savePreset(EMPTY, '   ', [], { makeId }).status).toBe('invalid');
    expect(savePreset(EMPTY, null, [], { makeId }).status).toBe('invalid');
    expect(savePreset(EMPTY, 'x', 'no', { makeId }).status).toBe('invalid');
  });
  it('reports a case-insensitive duplicate as exists and leaves the library alone', () => {
    const { library } = savePreset(EMPTY, 'Undead', [defaultForce(0)], { makeId });
    const r = savePreset(library, 'undead', [], { makeId });
    expect(r.status).toBe('exists');
    expect(r.library).toEqual(library);
  });
  it('overwrite keeps the id and replaces the forces', () => {
    const { library } = savePreset(EMPTY, 'Undead', [defaultForce(0)], { makeId });
    const id = library.presets[0].id;
    const r = savePreset(library, 'UNDEAD', [fullForce('f1', { share: 100 })], { overwrite: true, makeId });
    expect(r.status).toBe('saved');
    expect(r.library.presets).toHaveLength(1);
    expect(r.library.presets[0].id).toBe(id);
    expect(r.library.presets[0].forces[0].tier).toBe('severe');
  });
  it('resets region placement to nearParty', () => {
    const forces = [fullForce('f1', { share: 50, placement: { mode: 'region:abc' } }), fullForce('f2', { share: 50 })];
    const { library } = savePreset(EMPTY, 'R', forces, { makeId });
    expect(library.presets[0].forces.map((f) => f.placement)).toEqual([{ mode: 'nearParty' }, { mode: 'nearParty' }]);
  });
  it('never mutates its inputs', () => {
    const forces = [fullForce('f1', { share: 100 })];
    const before = structuredClone(forces);
    const lib = structuredClone(EMPTY);
    savePreset(lib, 'X', forces, { makeId });
    expect(forces).toEqual(before);
    expect(lib).toEqual(EMPTY);
  });
});

describe('renamePreset / deletePreset', () => {
  const lib = () => {
    let l = savePreset(EMPTY, 'Undead', [], { makeId }).library;
    l = savePreset(l, 'Goblins', [], { makeId }).library;
    return l;
  };
  it('renames, trimming', () => {
    const l = lib();
    const r = renamePreset(l, l.presets[0].id, '  Ghouls ');
    expect(r.status).toBe('saved');
    expect(r.library.presets[0].name).toBe('Ghouls');
    expect(l.presets[0].name).toBe('Undead');
  });
  it('rejects a colliding or empty name', () => {
    const l = lib();
    expect(renamePreset(l, l.presets[0].id, 'goblins').status).toBe('exists');
    expect(renamePreset(l, l.presets[0].id, ' ').status).toBe('invalid');
  });
  it('allows a case-only change of its own name', () => {
    const l = lib();
    const r = renamePreset(l, l.presets[0].id, 'UNDEAD');
    expect(r.status).toBe('saved');
    expect(r.library.presets[0].name).toBe('UNDEAD');
  });
  it('an unknown id is invalid', () => {
    expect(renamePreset(lib(), 'nope', 'x').status).toBe('invalid');
  });
  it('deletes by id and ignores an unknown id', () => {
    const l = lib();
    expect(deletePreset(l, l.presets[0].id).presets.map((p) => p.name)).toEqual(['Goblins']);
    expect(deletePreset(l, 'nope')).toEqual(l);
  });
});

describe('replaceForces', () => {
  it('assigns ids f1..fn', () => {
    const preset = { id: 'p', name: 'P', forces: [fullForce('f7', { share: 50 }), fullForce('f9', { share: 50 })] };
    expect(replaceForces(preset).map((f) => f.id)).toEqual(['f1', 'f2']);
  });
  it('returns copies (mutating the result leaves the preset alone)', () => {
    const preset = { id: 'p', name: 'P', forces: [fullForce('f1', { share: 100 })] };
    replaceForces(preset)[0].filters.traits.push('x');
    expect(preset.forces[0].filters.traits).toEqual(['undead']);
  });
});

describe('appendForces', () => {
  const current = [defaultForce(0, { share: 34 }), defaultForce(1, { share: 33 }), defaultForce(2, { share: 33 })];
  const preset = { id: 'p', name: 'P', forces: [fullForce('f1', { share: 100 })] };
  it('continues ids after the current max and keeps other fields', () => {
    const out = appendForces(current, preset);
    expect(out.map((f) => f.id)).toEqual(['f1', 'f2', 'f3', 'f4']);
    expect(out[3].tier).toBe('severe');
    expect(out[3].pinned).toEqual([troll]);
  });
  it('continues after a non-contiguous max', () => {
    const cur = [defaultForce(0, { id: 'f5', share: 100 })];
    expect(appendForces(cur, preset).map((f) => f.id)).toEqual(['f5', 'f6']);
  });
  it.each([2, 3, 7])('rebalances to an equal split totalling 100 for %i forces', (total) => {
    const cur = [defaultForce(0, { share: 100 })];
    const p = { id: 'p', name: 'P', forces: Array.from({ length: total - 1 }, (_, i) => fullForce(`f${i + 1}`)) };
    const out = appendForces(cur, p);
    expect(out).toHaveLength(total);
    expect(out.reduce((s, f) => s + f.share, 0)).toBe(100);
  });
  it('is a no-op for an empty preset', () => {
    expect(appendForces(current, { id: 'p', name: 'P', forces: [] })).toEqual(current);
  });
  it('does not mutate inputs', () => {
    const before = structuredClone(current);
    appendForces(current, preset);
    expect(current).toEqual(before);
  });
});

describe('round trip: every current force field survives save -> load -> add', () => {
  const full = [
    fullForce('f1', { name: 'Undead', share: 60, placement: { mode: 'nearParty' } }),
    fullForce('f2', {
      name: 'Goblins', hostility: 'players', retaliation: 'victimOnly', share: 40, tier: 'low',
      filters: { traits: ['goblin'], excludeTraits: [], levelOffsetMin: null, levelOffsetMax: 1, rarity: '', environments: [] },
      pinned: [troll, { pack: 'p', id: 'g', name: 'Goblin Boss', level: 2, count: 1 }],
    }),
  ];
  // The fixture must really exercise every key defaultForce knows about.
  it('the fixture covers every field defaultForce defines', () => {
    expect(Object.keys(full[0]).sort()).toEqual(Object.keys(defaultForce(0)).sort());
    expect(full[0].pinned.length).toBeGreaterThan(0);
    expect(full[0].tier).not.toBe(defaultForce(0).tier);
    expect(full[0].retaliation).not.toBe(defaultForce(0).retaliation);
  });
  const viaSetting = (lib) => readLibrary(JSON.parse(JSON.stringify(lib))); // what game.settings persists
  it('Load (replace) is deep-equal to the saved forces', () => {
    const { library } = savePreset(EMPTY, 'Mix', full, { makeId });
    const loaded = replaceForces(viaSetting(library).presets[0]);
    expect(loaded).toEqual(full.map((f) => normalizeForce(f)));
    expect(loaded).toEqual(full);
    expect(loaded[0].pinned).toEqual([troll]);
    expect(loaded.map((f) => f.tier)).toEqual(['severe', 'low']);
    expect(loaded.map((f) => f.retaliation)).toEqual(['attackerOnly', 'victimOnly']);
  });
  it('Add reassigns ids and equalizes shares, everything else deep-equal', () => {
    const { library } = savePreset(EMPTY, 'Mix', full, { makeId });
    const preset = viaSetting(library).presets[0];
    const base = [defaultForce(0, { share: 100, name: 'Existing' })];
    const out = appendForces(base, preset);
    expect(out.map((f) => f.id)).toEqual(['f1', 'f2', 'f3']);
    expect(out.map((f) => f.share)).toEqual([34, 33, 33]);
    const strip = ({ id, share, ...rest }) => rest;
    expect(out[0]).toEqual({ ...base[0], share: 34 });
    expect(out.slice(1).map(strip)).toEqual(full.map(strip));
  });
});

describe('forward compatibility: a stored preset that predates a field', () => {
  it('gets normalizeForce defaults for pinned, tier and retaliation, and still loads and adds', () => {
    const legacy = {
      version: 1,
      presets: [{
        id: 'p1', name: 'Legacy',
        forces: [{ id: 'f1', name: 'Old', hostility: 'all', share: 100,
          filters: { traits: ['undead'] }, placement: { mode: 'nearParty' } }],
      }],
    };
    const preset = readLibrary(legacy).presets[0];
    const [f] = replaceForces(preset);
    expect(f.pinned).toEqual([]);
    expect(f.tier).toBe('moderate');
    expect(f.retaliation).toBe('force');
    expect(f.hostility).toBe('all');
    expect(f.filters.traits).toEqual(['undead']);
    expect(appendForces([defaultForce(0)], preset)).toHaveLength(2);
  });
});
