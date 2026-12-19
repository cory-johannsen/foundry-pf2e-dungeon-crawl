import { readFileSync } from 'node:fs';
import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  validateWallTable, loadWallTable, getWallTable, setWallTable, wallEntryFor, wallPolygon, directionVector, bestWallLine, inWall, crossesWall, wallDamageFormula,
} from '../scripts/wall-of-fire.mjs';
import { pointInPolygon } from '../scripts/prose-zones.mjs';

// #1991: the pure half of the AI Wall of Fire: the reviewed row, the geometry and the placement search. The spell is the verbatim pf2e 8.7.2
// pack item (tests/fixtures/wall-of-fire-real.json), in the compendium shape and in a live-shaped form (a slug string, traits an Array).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const RAW = load('data/npc-wall-of-fire-table.json');
const PACK = load('tests/fixtures/wall-of-fire-real.json');
const G = 100;
const spell = (over = {}) => ({ id: 'wf1', name: PACK.name, slug: 'wall-of-fire', type: 'spell', rank: 4, system: structuredClone(PACK.system), ...over });
let ENTRY = null;
try { ENTRY = validateWallTable(RAW).entries[0]; } catch { /* the stub throws in the red phase: each test then fails by name */ }

afterEach(() => setWallTable(null));

describe('the reviewed table', () => {
  it('a valid row loads with no problems', () => {
    const { entries, problems } = validateWallTable(RAW);
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ slug: 'wall-of-fire', lineFeet: 60, thicknessFeet: 5, heightFeet: 10, rangeFeet: 120, cost: 3, durationSeconds: 60, save: null, damage: { formula: '4d6', type: 'fire', perRankAbove: 4, perRank: '1d6' } });
  });
  it('drops bad rows with a problem and keeps the rest: bad hash, a save, an unknown field, a duplicate', () => {
    const base = RAW.entries[0];
    const badHash = { ...structuredClone(base), descriptionHash: 'xyz' };
    const withSave = { ...structuredClone(base), save: { type: 'reflex' } };
    const extra = { ...structuredClone(base), surprise: 1 };
    const dup = structuredClone(base);
    const { entries, problems } = validateWallTable({ version: 1, entries: [badHash, withSave, extra, base, dup] });
    expect(entries).toHaveLength(1);
    const text = problems.join('\n');
    expect(text).toMatch(/descriptionHash must be 14 hex digits/);
    expect(text).toMatch(/save must be null/);
    expect(text).toMatch(/unknown field "surprise"/);
    expect(text).toMatch(/duplicate slug and descriptionHash/);
  });
  it('rejects a table that is not an object with an entries array', () => {
    expect(validateWallTable(null).entries).toEqual([]);
    expect(validateWallTable({ entries: 'no' }).problems).toHaveLength(1);
  });
  it('wallEntryFor matches the real item by slug and text hash, in the plain and the live shape', () => {
    setWallTable([ENTRY]);
    expect(wallEntryFor(spell())?.slug).toBe('wall-of-fire');
    const live = spell({ system: { ...structuredClone(PACK.system), traits: { value: Array.from(PACK.system.traits.value) } } });
    expect(wallEntryFor(live)).toBe(getWallTable()[0]);
    expect(wallEntryFor({ ...spell(), slug: undefined })?.slug).toBe('wall-of-fire'); // a spell with no slug: derived from its name
  });
  it('a changed text, another slug or no table gives null (the pin)', () => {
    setWallTable([ENTRY]);
    const changed = spell();
    changed.system.description.value = changed.system.description.value.replace('4d6', '5d6');
    expect(wallEntryFor(changed)).toBeNull();
    expect(wallEntryFor(spell({ slug: 'fireball' }))).toBeNull();
    expect(wallEntryFor(null)).toBeNull();
    setWallTable(null);
    expect(wallEntryFor(spell())).toBeNull();
  });
  it('loadWallTable fetches the shipped table, caches it, and never rejects', async () => {
    const fetchSpy = vi.fn(async () => ({ ok: true, json: async () => RAW }));
    vi.stubGlobal('fetch', fetchSpy);
    expect(await loadWallTable()).toHaveLength(1);
    expect(getWallTable()).toHaveLength(1);
    expect(fetchSpy.mock.calls[0][0]).toBe('modules/pf2e-dungeon-crawl/data/npc-wall-of-fire-table.json');
    setWallTable(null);
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await loadWallTable()).toEqual([]);
    vi.unstubAllGlobals();
  });
});

describe('geometry', () => {
  const area = (pts) => Math.abs(pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + (p.x * q.y - q.x * p.y); }, 0)) / 2;
  it('directionVector: index k is k x 45 degrees, 0 east, y down', () => {
    expect(directionVector(0)).toEqual({ dx: 1, dy: 0 });
    const se = directionVector(1);
    expect(se.dx).toBeCloseTo(Math.SQRT1_2); expect(se.dy).toBeCloseTo(Math.SQRT1_2);
    expect(directionVector(2).dx).toBeCloseTo(0); expect(directionVector(2).dy).toBeCloseTo(1);
    expect(directionVector(4).dx).toBeCloseTo(-1);
    expect(directionVector(6).dy).toBeCloseTo(-1);
  });
  it('wallPolygon: a 4-point rectangle of the given length and thickness along an axis', () => {
    const poly = wallPolygon({ x: 100, y: 200 }, { x: 700, y: 200 }, 100);
    expect(poly).toHaveLength(4);
    expect(area(poly)).toBeCloseTo(600 * 100);
    expect(Math.min(...poly.map((p) => p.y))).toBeCloseTo(150);
    expect(Math.max(...poly.map((p) => p.y))).toBeCloseTo(250);
    expect(Math.min(...poly.map((p) => p.x))).toBeCloseTo(100);
    expect(Math.max(...poly.map((p) => p.x))).toBeCloseTo(700);
  });
  it('wallPolygon: along a diagonal', () => {
    const poly = wallPolygon({ x: 0, y: 0 }, { x: 300, y: 300 }, 100);
    expect(poly).toHaveLength(4);
    expect(area(poly)).toBeCloseTo(Math.hypot(300, 300) * 100);
    expect(pointInPolygon({ x: 150, y: 150 }, poly)).toBe(true);
    expect(pointInPolygon({ x: 150, y: 0 }, poly)).toBe(false);
    expect(pointInPolygon({ x: 170, y: 130 }, poly)).toBe(true); // 28 px off the centre-line, inside the half thickness of 50
    expect(pointInPolygon({ x: 200, y: 100 }, poly)).toBe(false); // 71 px off
  });
});

// A wall due south from the middle of the square (7, 0): x = 750, y from 0 to 1200.
const col = (gx, gy0, squares = 12) => ({ a: { x: gx * G + 50, y: gy0 * G }, b: { x: gx * G + 50, y: (gy0 + squares) * G } });
const wallOf = (over = {}) => {
  const { a, b } = col(7, 0);
  return { a, b, polygon: wallPolygon(a, b, G), baseElevation: 0, heightFeet: 10, ...over };
};

describe('inWall and crossesWall', () => {
  it('inWall: true inside, false outside, false at or above baseElevation + 10', () => {
    const w = wallOf();
    expect(inWall({ x: 750, y: 600 }, w, 0)).toBe(true);
    expect(inWall({ x: 720, y: 600 }, w, 5)).toBe(true);
    expect(inWall({ x: 900, y: 600 }, w, 0)).toBe(false);
    expect(inWall({ x: 750, y: 600 }, w, 10)).toBe(false);
    expect(inWall({ x: 750, y: 600 }, w, 15)).toBe(false);
    expect(inWall({ x: 750, y: 600 }, wallOf({ baseElevation: 20 }), 25)).toBe(true); // 25 < 20 + 10
    expect(inWall({ x: 750, y: 600 }, wallOf({ baseElevation: 20 }), 30)).toBe(false);
  });
  it('crossesWall: a segment through the wall and one that enters and ends inside', () => {
    const w = wallOf();
    expect(crossesWall({ x: 450, y: 600 }, { x: 1050, y: 600 }, w, { elevation: 0 })).toBe(true);
    expect(crossesWall({ x: 450, y: 600 }, { x: 750, y: 600 }, w, { elevation: 0 })).toBe(true);
  });
  it('crossesWall: a plain exit from inside the wall is not a crossing (#1991 reading: it never passes through the wall)', () => {
    const w = wallOf();
    expect(crossesWall({ x: 750, y: 600 }, { x: 950, y: 600 }, w, { elevation: 0 })).toBe(false);
    expect(crossesWall({ x: 750, y: 600 }, { x: 750, y: 1500 }, w, { elevation: 0 })).toBe(false);
  });
  it('crossesWall: false for both ends inside, for a segment that touches nothing, and for a move that stays on one side', () => {
    const w = wallOf();
    expect(crossesWall({ x: 750, y: 300 }, { x: 750, y: 900 }, w, { elevation: 0 })).toBe(false); // both inside
    expect(crossesWall({ x: 450, y: 300 }, { x: 450, y: 900 }, w, { elevation: 0 })).toBe(false); // alongside
    expect(crossesWall({ x: 450, y: 1500 }, { x: 1050, y: 1500 }, w, { elevation: 0 })).toBe(false); // past the end
    expect(crossesWall({ x: 450, y: 600 }, { x: 500, y: 650 }, w, { elevation: 0 })).toBe(false); // a short step on one side
  });
  it('crossesWall: a move that goes in and comes back out to the start is not a crossing (the pre and post centres are the same)', () => {
    const w = wallOf();
    expect(crossesWall({ x: 450, y: 600 }, { x: 450, y: 600 }, w, { elevation: 0 })).toBe(false);
  });
  it('crossesWall: false above the wall and for a teleport', () => {
    const w = wallOf();
    expect(crossesWall({ x: 450, y: 600 }, { x: 1050, y: 600 }, w, { elevation: 10 })).toBe(false);
    expect(crossesWall({ x: 450, y: 600 }, { x: 1050, y: 600 }, w, { elevation: 0, teleport: true })).toBe(false);
  });
});

describe('wallDamageFormula', () => {
  it('rank 4 is 4d6 fire, +1d6 per rank above 4', () => {
    expect(wallDamageFormula(ENTRY, 4)).toBe('(4d6)[fire]');
    expect(wallDamageFormula(ENTRY, 5)).toBe('(5d6)[fire]');
    expect(wallDamageFormula(ENTRY, 6)).toBe('(6d6)[fire]');
    expect(wallDamageFormula(ENTRY, undefined)).toBe('(4d6)[fire]');
    expect(wallDamageFormula(ENTRY, 3)).toBe('(4d6)[fire]');
  });
});

describe('bestWallLine', () => {
  const tok = (gx, gy, extra = {}) => ({ x: gx * G, y: gy * G, width: 1, height: 1, ...extra });
  const who = (id, gx, gy) => ({ id, token: tok(gx, gy) });
  const run = (over) => bestWallLine({ caster: who('c', 5, 5), enemies: [], allies: [], startSquares: [{ gx: 7, gy: 0 }], entry: ENTRY, gridSize: G, gridDistance: 5, ...over });

  it('picks the direction that puts both enemies on the far side of the caster', () => {
    const best = run({ enemies: [who('e1', 9, 4), who('e2', 9, 6)] });
    expect(best).toMatchObject({ dir: 2, enemiesSeparated: 2, enemiesInWall: 0, alliesInWall: 0, score: 2, start: { gx: 7, gy: 0 } });
    expect(best.polygon).toHaveLength(4);
    expect(best.a.x).toBeCloseTo(750);
    expect(best.b.y).toBeCloseTo(1200);
  });
  it('a diagonal wall is eight diagonal squares (60 feet at 5-10-5) long', () => {
    const best = run({ caster: who('c', 5, 5), enemies: [who('e1', 9, 9)], startSquares: [{ gx: 10, gy: 3 }] });
    expect(best.dir).toBe(3); // south-west from (10,3) runs across the line between the caster and (9,9)
    expect(Math.hypot(best.b.x - best.a.x, best.b.y - best.a.y)).toBeCloseTo(8 * Math.SQRT2 * G);
  });
  it('rejects a placement whose only caught creature is an ally in the wall (and accepts it without the ally)', () => {
    const enemy = who('e1', 9, 5);
    expect(run({ enemies: [enemy], allies: [who('a1', 7, 5)] })).toBeNull();
    expect(run({ enemies: [enemy], allies: [who('a1', 3, 5)] })).toMatchObject({ dir: 2, enemiesSeparated: 1, alliesInWall: 0 });
  });
  it('rejects a placement that catches no enemy (and accepts it with one on the far side)', () => {
    expect(run({ enemies: [who('e1', 1, 9)] })).toBeNull();
    expect(run({ enemies: [who('e1', 9, 5)] })).not.toBeNull();
  });
  it('returns null with no enemies', () => {
    expect(run({ enemies: [] })).toBeNull();
  });
  it('an ally in the wall counts -2: separated + in wall - 2 x allies in wall', () => {
    const best = run({ enemies: [who('e1', 9, 5), who('inWall', 7, 3)], allies: [who('a1', 7, 8)] });
    expect(best).toMatchObject({ dir: 2, enemiesSeparated: 1, enemiesInWall: 1, alliesInWall: 1, score: 0 });
  });
  it('the caster standing in the wall counts as an ally in it', () => {
    const best = run({ caster: who('c', 7, 5), enemies: [who('e1', 9, 5), who('e2', 7, 2)] });
    expect(best).toMatchObject({ enemiesInWall: 1, alliesInWall: 1 });
  });
  it('a creature with a multi-square token is judged by its centre', () => {
    const big = { id: 'big', token: tok(8, 4, { width: 2, height: 2 }) }; // centre (900, 500): east of x=750
    expect(run({ enemies: [big] })).toMatchObject({ dir: 2, enemiesSeparated: 1 });
  });
  it('ties: the midpoint nearest the closest enemy wins, whatever the order of the start squares', () => {
    const enemies = [who('e1', 9, 5), who('e2', 9, 6)];
    const starts = [{ gx: 7, gy: 1 }, { gx: 7, gy: 0 }];
    expect(run({ enemies, startSquares: starts }).start).toEqual({ gx: 7, gy: 0 });
    expect(run({ enemies, startSquares: [...starts].reverse() }).start).toEqual({ gx: 7, gy: 0 });
  });
  it('ties: equal midpoint distance goes to the lowest direction index', () => {
    // The enemy is in the start row and past the reach of every other line from (7,5): only the north and south walls separate it, mirror images about it.
    const best = run({ enemies: [who('e1', 30, 5)], startSquares: [{ gx: 7, gy: 5 }] });
    expect(best).toMatchObject({ dir: 2, enemiesSeparated: 1 }); // north (6) and south (2) tie on score and midpoint distance
  });
  it('ties: equal direction goes to the lowest start square', () => {
    const best = run({ caster: who('c', 5, 5), enemies: [who('e1', 5, 9)], startSquares: [{ gx: 0, gy: 7 }, { gx: -1, gy: 7 }] });
    expect(best).toMatchObject({ dir: 0, start: { gx: -1, gy: 7 } });
    const swapped = run({ caster: who('c', 5, 5), enemies: [who('e1', 5, 9)], startSquares: [{ gx: -1, gy: 7 }, { gx: 0, gy: 7 }] });
    expect(swapped.start).toEqual({ gx: -1, gy: 7 });
  });
  it('never starts beyond 120 feet of the caster', () => {
    const enemies = [who('e1', 31, 5)];
    expect(run({ enemies, startSquares: [{ gx: 29, gy: 5 }] })).not.toBeNull(); // 24 squares = 120 ft: allowed
    expect(run({ enemies, startSquares: [{ gx: 30, gy: 5 }] })).toBeNull(); // 25 squares = 125 ft
    expect(run({ enemies, startSquares: [{ gx: 5, gy: 30 }] })).toBeNull();
    expect(run({ enemies, startSquares: [{ gx: 29, gy: 11 }] })).toBeNull(); // 24 across and 6 down: 24 + 3 squares of diagonal = 135 ft
  });
  it('never starts without line of sight (an injected hasLineOfSight)', () => {
    const enemies = [who('e1', 9, 5)];
    expect(run({ enemies, hasLineOfSight: () => false })).toBeNull();
    const seen = vi.fn(() => true);
    expect(run({ enemies, hasLineOfSight: seen })).not.toBeNull();
    expect(seen).toHaveBeenCalledWith({ gx: 7, gy: 0 });
  });
  it('a flyer standing in the footprint at elevation 25 is not "in the wall" (it separates nothing here, so the placement is rejected)', () => {
    expect(run({ enemies: [{ id: 'f', token: tok(7, 3, { elevation: 25 }) }] })).toBeNull();
    expect(run({ enemies: [{ id: 'f', token: tok(7, 3, { elevation: 5 }) }] })).toMatchObject({ enemiesInWall: 1 });
  });
  it('a creature above the wall (token elevation 10) is still scored by position: elevation is a damage-time rule', () => {
    const flyer = { id: 'f', token: tok(9, 5, { elevation: 25 }) };
    expect(run({ enemies: [flyer] })).not.toBeNull();
  });
});
