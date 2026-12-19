import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { wallOfFireEntries, buildWallRegionData, executeWallOfFire } from '../scripts/wall-of-fire-execute.mjs';
import { setWallTable, wallEntryFor } from '../scripts/wall-of-fire.mjs';
import { sweepExpiredSpellRegions, removeCombatSpellRegions, SPELL_REGION_FLAG } from '../scripts/spell-region.mjs';
import { spellFireRegionSources } from '../scripts/fire-sources.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';
import { realWallSpell, wallWorld, wallCore, WALL_TABLE, MODULE, G, Collection } from './helpers/wall-of-fire-fixture.mjs';

// #1991, Task 2: the vocabulary entries, the Region data and the cast-and-place executor, with the real pf2e 8.7.2 Wall of Fire
// (tests/fixtures/wall-of-fire-real.json), plain and live-shaped, and the real spell-Region sweep and combat-end removal.
const turn = (actionsRemaining = 3) => ({ actionsRemaining });
const entriesOf = (w, core = wallCore(w), t = turn()) => wallOfFireEntries(w.combat, w.caster, w.foes, w.friends, t, core);

beforeEach(() => {
  installGlobals();
  setWallTable(WALL_TABLE);
});
afterEach(() => { setWallTable(null); vi.restoreAllMocks(); });

describe('wallOfFireEntries', () => {
  it('offers one entry for a caster with the spell: the placement, a stable castKey, the row\'s cost', () => {
    const w = wallWorld();
    const [e, ...rest] = entriesOf(w);
    expect(rest).toEqual([]);
    expect(e).toMatchObject({ itemId: 'wf1', spellId: 'wf1', entryId: 'e1', slug: 'wall-of-fire', name: 'Wall of Fire', cost: 3, targetId: null, dir: 6, start: { gx: 9, gy: 8 }, enemiesInWall: 2, alliesInWall: 0 }); // a wall up the enemies' own column scores as high as one that splits them, and its midpoint is nearer the closest foe.toEqual(expect.arrayContaining(['fire', 'concentrate']));
    expect(e.castKey).toMatch(/^s:caster:wf1:1:0:wall:6:9:8$/);
    expect(e.effectSummary).toMatch(/4d6 fire/);
    expect(entriesOf(w)[0].castKey).toBe(e.castKey);
  });
  it('works on the live shapes: spellcasting and spells as Collections, traits a Set beside the Array', () => {
    const w = wallWorld({ live: true, spell: realWallSpell({ live: true }) });
    expect(entriesOf(w)).toHaveLength(1);
  });
  it('a null actor or a combatant with no token offers nothing and never throws', () => {
    const w = wallWorld();
    w.caster.actor = null;
    expect(entriesOf(w)).toEqual([]);
    const w2 = wallWorld();
    w2.caster.token = null;
    expect(entriesOf(w2)).toEqual([]);
  });
  it('offers nothing: no row, a changed text, too few actions, no uses, an expended prepared slot, no acceptable placement, a non-module combat', () => {
    setWallTable([]);
    expect(entriesOf(wallWorld())).toEqual([]);
    setWallTable(WALL_TABLE);
    const changed = realWallSpell();
    changed.system.description.value += '<p>Changed.</p>';
    expect(entriesOf(wallWorld({ spell: changed }))).toEqual([]);
    expect(entriesOf(wallWorld(), wallCore(null), turn(2))).toEqual([]);
    const spent = realWallSpell();
    spent.system.location = { value: 'e1', uses: { value: 0, max: 1 } };
    expect(entriesOf(wallWorld({ spell: spent }))).toEqual([]);
    const w = wallWorld();
    w.entry.system = { prepared: { value: 'prepared' }, slots: { slot4: { prepared: [{ id: 'wf1', expended: true }] } } };
    expect(entriesOf(w)).toEqual([]);
    expect(entriesOf(wallWorld({ enemies: [] }))).toEqual([]);
    const w2 = wallWorld();
    expect(entriesOf(w2, wallCore(w2, { isModuleCombat: () => false }))).toEqual([]);
  });
  it('never offers a placement that catches only allies, and none out of the caster\'s sight', () => {
    // the only separating wall runs through the ally standing between the caster and the enemy
    const onlyAlly = wallWorld({ enemies: [['e1', 9, 5]], allies: [['a1', 7, 5]] });
    const best = entriesOf(onlyAlly)[0];
    expect(best).toBeTruthy(); // a wall that clears the ally exists
    expect(best.alliesInWall).toBe(0);
    expect(best.enemiesSeparated + best.enemiesInWall).toBeGreaterThan(0);
    const w = wallWorld();
    expect(entriesOf(w, wallCore(w, { hasLineOfSight: () => false }))).toEqual([]);
  });
  it('a heightened spell (rank 6) is still offered, and the row is matched by slug and text', () => {
    const w = wallWorld({ spell: realWallSpell({ rank: 6, live: true }) });
    expect(entriesOf(w)).toHaveLength(1);
    expect(wallEntryFor(w.entry.spells.contents[0])).not.toBeNull();
  });
});

describe('buildWallRegionData', () => {
  const placed = () => {
    const w = wallWorld();
    const [cand] = entriesOf(w);
    const wall = { a: { x: 750, y: 0 }, b: { x: 750, y: 1200 }, polygon: [{ x: 700, y: 0 }, { x: 800, y: 0 }, { x: 800, y: 1200 }, { x: 700, y: 1200 }] };
    return { w, cand, wall, args: { spell: w.spell, wall, entry: WALL_TABLE[0], rank: 4, castKey: cand.castKey, worldTime: 1000, casterToken: w.caster.token, casterId: 'caster', itemId: 'wf1' } };
  };
  it('a polygon shape of 4 points (a flat points array), the pf2e origin flags, the module flags', () => {
    const { args } = placed();
    const data = buildWallRegionData(args);
    expect(data.name).toBe('Wall of Fire');
    expect(data.shapes).toEqual([{ type: 'polygon', points: [700, 0, 800, 0, 800, 1200, 700, 1200], hole: false }]);
    expect(data.visibility).toBe(2);
    expect(data.highlightMode).toBe('coverage');
    expect(data.flags.pf2e.origin).toMatchObject({ name: 'Wall of Fire', slug: 'wall-of-fire', type: 'spell', castRank: 4, actor: 'Actor.caster' });
    expect(data.flags.pf2e.origin.traits).toEqual(expect.arrayContaining(['fire']));
    expect(data.flags.pf2e.areaShape).toBe('line');
    expect(data.flags[MODULE][SPELL_REGION_FLAG]).toEqual({ castKey: args.castKey, expiresAtWorldTime: 1060, endsWithCombat: true });
    expect(data.flags[MODULE].wallOfFire).toMatchObject({ casterId: 'caster', itemId: 'wf1', rank: 4, damage: '(4d6)[fire]', thicknessFeet: 5, heightFeet: 10, baseElevation: 0, hits: {}, a: { x: 750, y: 0 }, b: { x: 750, y: 1200 } });
  });
  it('a rank 5 wall carries the 5d6 formula', () => {
    const { args } = placed();
    expect(buildWallRegionData({ ...args, rank: 5 }).flags[MODULE].wallOfFire.damage).toBe('(5d6)[fire]');
  });
  it('null when getOriginData throws', () => {
    const { args } = placed();
    args.spell.getOriginData = () => { throw new Error('no origin'); };
    expect(buildWallRegionData(args)).toBeNull();
  });
  it('the fire-source reader (#1594) lists the built Region as a lit magical fire source, unchanged', () => {
    const { w, args } = placed();
    const regions = w.regions;
    regions.push({ id: 'r1', ...buildWallRegionData(args), getFlag: () => null, testPoint: () => true, bounds: { x: 700, y: 0, width: 100, height: 1200 } });
    const sources = spellFireRegionSources({ id: 's', grid: { size: G }, regions });
    expect(sources).toHaveLength(1);
    expect(sources[0]).toMatchObject({ kind: 'spellFire', regionId: 'r1', magical: true, lit: true });
  });
});

describe('executeWallOfFire', () => {
  const run = async (w, core = wallCore(w), cand = entriesOf(w, core)[0]) => ({ cand, result: await executeWallOfFire(w.combat, w.caster, cand, core), core });
  it('casts through core.castSpellEntry, places one Region, posts the card with the Concealed note and the direction', async () => {
    const w = wallWorld();
    const { result, core } = await run(w);
    expect(result).toMatchObject({ performed: true, attacks: 0 });
    expect(core.castSpellEntry).toHaveBeenCalledOnce();
    expect(core.castSpellEntry.mock.calls[0][1]).toBe(w.entry);
    expect(core.castSpellEntry.mock.calls[0][2]).toBe(w.spell);
    expect(w.entry.cast).toHaveBeenCalledOnce();
    expect(w.regions).toHaveLength(1);
    expect(w.regions[0].flags[MODULE][SPELL_REGION_FLAG]).toMatchObject({ expiresAtWorldTime: 1060, endsWithCombat: true });
    expect(w.regions[0].shapes[0].points).toHaveLength(8);
    const card = core.gmCard.mock.calls.map((c) => c[0]).join('\n');
    expect(card).toMatch(/Concealed from creatures on the opposite side/);
    expect(card).toMatch(/north/);
    expect(result.text).toMatch(/Wall of Fire/);
  });
  it('re-derives the placement and refuses a stale one (an enemy moved, so the candidate is no longer the best wall)', async () => {
    const w = wallWorld();
    const core = wallCore(w);
    const cand = entriesOf(w, core)[0];
    w.foes[0].token.x = 1 * G; w.foes[1].token.x = 1 * G; // both now on the caster's side of the line
    const result = await executeWallOfFire(w.combat, w.caster, cand, core);
    expect(result.performed).toBe(false);
    expect(core.castSpellEntry).not.toHaveBeenCalled();
    expect(w.regions).toHaveLength(0);
  });
  it('a thrown Region creation still returns performed: true with a GM line', async () => {
    const w = wallWorld();
    w.scene.createEmbeddedDocuments = vi.fn(async () => { throw new Error('permission denied'); });
    const { result, core } = await run(w);
    expect(result.performed).toBe(true);
    expect(core.gmCard.mock.calls.map((c) => c[0]).join('\n')).toMatch(/Region could not be placed/);
  });
  it('a thrown cast returns performed: false and creates no Region', async () => {
    const w = wallWorld();
    const core = wallCore(w, { castSpellEntry: vi.fn(async () => { throw new Error('cast failed'); }) });
    const { result } = await run(w, core);
    expect(result.performed).toBe(false);
    expect(w.regions).toHaveLength(0);
    expect(w.scene.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it('a second call with the same castKey places no second Region and casts nothing', async () => {
    const w = wallWorld();
    const core = wallCore(w);
    const cand = entriesOf(w, core)[0];
    expect((await executeWallOfFire(w.combat, w.caster, cand, core)).performed).toBe(true);
    const again = await executeWallOfFire(w.combat, w.caster, cand, core);
    expect(again.performed).toBe(false);
    expect(w.regions).toHaveLength(1);
    expect(core.castSpellEntry).toHaveBeenCalledOnce();
  });
  it('two calls racing for one cast place one Region', async () => {
    const w = wallWorld();
    const core = wallCore(w);
    const cand = entriesOf(w, core)[0];
    await Promise.all([executeWallOfFire(w.combat, w.caster, cand, core), executeWallOfFire(w.combat, w.caster, cand, core)]);
    expect(w.regions).toHaveLength(1);
    expect(core.castSpellEntry).toHaveBeenCalledOnce();
  });
  it('a non-GM client does nothing; so does a missing spell', async () => {
    const w = wallWorld();
    const core = wallCore(w, { isActiveGm: () => false });
    expect((await executeWallOfFire(w.combat, w.caster, entriesOf(w)[0], core)).performed).toBe(false);
    expect(core.castSpellEntry).not.toHaveBeenCalled();
    const core2 = wallCore(w);
    expect((await executeWallOfFire(w.combat, w.caster, { ...entriesOf(w)[0], spellId: 'nope' }, core2)).performed).toBe(false);
  });
  it('the cast rank is the spell\'s rank: a rank 6 cast stores the 6d6 wall', async () => {
    const w = wallWorld({ spell: realWallSpell({ rank: 6, live: true }) });
    await run(w);
    expect(w.regions[0].flags[MODULE].wallOfFire).toMatchObject({ rank: 6, damage: '(6d6)[fire]' });
  });
  it('the Region is swept at expiresAtWorldTime by the real sweep, and removed at combat end by the real removal', async () => {
    const w = wallWorld();
    await run(w);
    expect(await sweepExpiredSpellRegions(w.scene, 1059)).toBe(0);
    expect(w.regions).toHaveLength(1);
    expect(await sweepExpiredSpellRegions(w.scene, 1060)).toBe(1);
    expect(w.regions).toHaveLength(0);
    const w2 = wallWorld();
    await run(w2);
    expect(await removeCombatSpellRegions(w2.scene)).toBe(1);
    expect(w2.regions).toHaveLength(0);
  });
});
