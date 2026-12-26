import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { runWallTurnStart, runWallCrossing, registerWallOfFireHooks, snapshotWallPositions, buildWallRegionData } from '../scripts/wall-of-fire-execute.mjs';
import { setWallTable } from '../scripts/wall-of-fire.mjs';
import { clearArrivals } from '../scripts/token-destination.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';
import { realWallSpell, wallWorld, wallCore, WALL_TABLE, MODULE, G } from './helpers/wall-of-fire-fixture.mjs';

// #1991, Task 3: the damage of a Wall of Fire: the start of a creature's turn inside it, and a move across it. The Regions are live-shaped
// Foundry 14 documents (a flat `points` polygon, `getFlag`, an `update` that MERGES dotted flag paths like a live update) carrying the real
// wallOfFire record built by buildWallRegionData; the spell is the real pf2e 8.7.2 item.
const WALL = { a: { x: 750, y: 0 }, b: { x: 750, y: 1200 }, polygon: [{ x: 700, y: 0 }, { x: 800, y: 0 }, { x: 800, y: 1200 }, { x: 700, y: 1200 }] };
const WALL_B = { a: { x: 950, y: 0 }, b: { x: 950, y: 1200 }, polygon: [{ x: 900, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 1200 }, { x: 900, y: 1200 }] };

/** A world with the caster at (5,5) and creatures placed by [id, gx, gy, opts]; each wall is a Region as the executor would have made it. */
async function world({ enemies = [], allies = [], rank = 4, walls = [WALL], expires = 60, baseElevation = 0 } = {}) {
  const w = wallWorld({ enemies, allies, spell: realWallSpell({ rank, live: true }) });
  w.combat.round = 2;
  w.combat.turn = 1;
  w.caster.token.elevation = baseElevation;
  w.walls = [];
  for (const [i, wall] of walls.entries()) {
    const data = buildWallRegionData({ spell: w.spell, wall, entry: WALL_TABLE[0], rank, castKey: `k${i}`, worldTime: 1000 + expires - 60, casterToken: w.caster.token, casterId: 'caster', itemId: 'wf1' });
    const [region] = await w.scene.createEmbeddedDocuments('Region', [data]);
    w.walls.push(region);
  }
  return w;
}
const at = (c, gx, gy) => { c.token.x = gx * G; c.token.y = gy * G; };
const damaged = (core) => core.applyBasicSaveDamage.mock.calls.map((c) => [c[2].id, c[0].formula, c[1]]);
const tokenOf = (c, scene) => ({ id: c.token.id, x: c.token.x, y: c.token.y, width: 1, height: 1, elevation: c.token.elevation ?? 0, parent: scene });

beforeEach(() => { installGlobals(); setWallTable(WALL_TABLE); clearArrivals(); });
afterEach(() => { setWallTable(null); vi.restoreAllMocks(); });

describe('start of turn', () => {
  it('a creature inside takes 4d6 fire once for that turn, no matter how often the hook runs; outside takes none', async () => {
    const w = await world({ enemies: [['in', 7, 3], ['out', 9, 3]] });
    const core = wallCore(w);
    const [inside, outside] = w.foes;
    await runWallTurnStart(w.combat, inside, core);
    await runWallTurnStart(w.combat, inside, core);
    await runWallTurnStart(w.combat, outside, core);
    expect(damaged(core)).toEqual([['in', '(4d6)[fire]', 'failure']]);
    expect(core.applyBasicSaveDamage.mock.calls[0][3]).toBe(w.caster); // the caster is the damage source
    expect(w.walls[0].flags[MODULE].wallOfFire.hits).toEqual({ in: '2:1' });
  });
  it('#3385: the wall spell has no area (pf2e system.area is null), so its hit passes no area-damage option', async () => {
    const w = await world({ enemies: [['in', 7, 3]] });
    const core = wallCore(w);
    await runWallTurnStart(w.combat, w.foes[0], core);
    expect(core.applyBasicSaveDamage.mock.calls[0][4]).toBeUndefined();
  });
  it('the next turn is a separate hit (the stamp is round:turn)', async () => {
    const w = await world({ enemies: [['in', 7, 3]] });
    const core = wallCore(w);
    await runWallTurnStart(w.combat, w.foes[0], core);
    w.combat.round = 3;
    await runWallTurnStart(w.combat, w.foes[0], core);
    expect(core.applyBasicSaveDamage).toHaveBeenCalledTimes(2);
    expect(w.walls[0].flags[MODULE].wallOfFire.hits.in).toBe('3:1');
  });
  it('the stamp is written by a dotted-path update (a live update merges objects, it does not replace them)', async () => {
    const w = await world({ enemies: [['in', 7, 3], ['in2', 7, 4]] });
    const core = wallCore(w);
    await runWallTurnStart(w.combat, w.foes[0], core);
    await runWallTurnStart(w.combat, w.foes[1], core);
    expect(w.walls[0].update.mock.calls.map((c) => Object.keys(c[0])[0])).toEqual([`flags.${MODULE}.wallOfFire.hits.in`, `flags.${MODULE}.wallOfFire.hits.in2`]);
    expect(w.walls[0].flags[MODULE].wallOfFire.hits).toEqual({ in: '2:1', in2: '2:1' }); // the first stamp survives the second update
    expect(w.walls[0].flags[MODULE].wallOfFire.damage).toBe('(4d6)[fire]'); // and so does the rest of the record
  });
  it('elevation: 10 feet or more above the wall base is unhurt, 5 feet is hurt', async () => {
    const w = await world({ enemies: [['high', 7, 3, { elevation: 10 }], ['low', 7, 4, { elevation: 5 }]] });
    const core = wallCore(w);
    await runWallTurnStart(w.combat, w.foes[0], core);
    await runWallTurnStart(w.combat, w.foes[1], core);
    expect(damaged(core).map((d) => d[0])).toEqual(['low']);
  });
  it('the caster takes it when it starts its turn inside; an ally does too; a defeated creature does not', async () => {
    const w = await world({ enemies: [['dead', 7, 3, { defeated: true }]], allies: [['ally', 7, 6]] });
    at(w.caster, 7, 5);
    const core = wallCore(w);
    await runWallTurnStart(w.combat, w.caster, core);
    await runWallTurnStart(w.combat, w.friends[0], core);
    await runWallTurnStart(w.combat, w.foes[0], core);
    expect(damaged(core).map((d) => d[0])).toEqual(['caster', 'ally']);
  });
  it('a rank 5 wall rolls 5d6', async () => {
    const w = await world({ enemies: [['in', 7, 3]], rank: 5 });
    const core = wallCore(w);
    await runWallTurnStart(w.combat, w.foes[0], core);
    expect(core.rollDamage).toHaveBeenCalledWith('(5d6)[fire]');
  });
  it('no save is rolled: the creature rolls nothing and the damage goes in as a failure (full damage)', async () => {
    const w = await world({ enemies: [['in', 7, 3]] });
    const reflex = { roll: vi.fn(async () => {}) };
    w.foes[0].actor.saves = { reflex, fortitude: reflex, will: reflex };
    const core = wallCore(w, { rollSave: vi.fn(), rollSaveWithReactions: vi.fn() });
    await runWallTurnStart(w.combat, w.foes[0], core);
    expect(reflex.roll).not.toHaveBeenCalled();
    expect(core.rollSave).not.toHaveBeenCalled();
    expect(core.applyBasicSaveDamage.mock.calls[0][1]).toBe('failure');
  });
  it('the card names the creature, the wall and the damage', async () => {
    const w = await world({ enemies: [['in', 7, 3]] });
    const core = wallCore(w);
    await runWallTurnStart(w.combat, w.foes[0], core);
    const html = core.chatLine.mock.calls.map((c) => c[0]).join('\n');
    expect(html).toMatch(/Wall of Fire/);
    expect(html).toMatch(/in/);
    expect(html).toMatch(/14/);
    expect(html).toMatch(/no save/);
  });
  it('a non-GM client, a non-module combat, an expired Region and a Region with no record do nothing', async () => {
    const w = await world({ enemies: [['in', 7, 3]] });
    await runWallTurnStart(w.combat, w.foes[0], wallCore(w, { isActiveGm: () => false }));
    await runWallTurnStart(w.combat, w.foes[0], wallCore(w, { isModuleCombat: () => false }));
    const expired = wallCore(w, { worldTime: () => 1060 });
    await runWallTurnStart(w.combat, w.foes[0], expired);
    delete w.walls[0].flags[MODULE].wallOfFire;
    const bare = wallCore(w);
    await runWallTurnStart(w.combat, w.foes[0], bare);
    for (const c of [expired, bare]) expect(c.applyBasicSaveDamage).not.toHaveBeenCalled();
    expect(w.walls[0].update).not.toHaveBeenCalled();
  });
  it('a throwing damage call is caught and the next wall still runs', async () => {
    const w = await world({ enemies: [['in', 7, 3]], walls: [WALL, WALL] });
    at(w.foes[0], 7, 3);
    const core = wallCore(w, { applyBasicSaveDamage: vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue(undefined) });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await runWallTurnStart(w.combat, w.foes[0], core);
    expect(core.applyBasicSaveDamage).toHaveBeenCalledTimes(2);
  });
});

describe('crossing', () => {
  const pre = (gx, gy, elevation = 0) => ({ x: gx * G, y: gy * G, elevation });
  const cross = async (w, c, from, core = wallCore(w), options = {}) => { await runWallCrossing(w.combat, tokenOf(c, w.scene), from, core, options); return core; };

  it('a move through the wall takes the damage once', async () => {
    const w = await world({ enemies: [['mv', 9, 3]] });
    const core = await cross(w, w.foes[0], pre(5, 3));
    expect(damaged(core)).toEqual([['mv', '(4d6)[fire]', 'failure']]);
  });
  it('a move that enters and ends inside takes it once; a later turn start inside is a separate hit with its own stamp', async () => {
    const w = await world({ enemies: [['mv', 7, 3]] });
    const core = await cross(w, w.foes[0], pre(5, 3));
    expect(damaged(core)).toHaveLength(1);
    await runWallTurnStart(w.combat, w.foes[0], core);
    expect(damaged(core)).toHaveLength(2);
    expect(w.walls[0].flags[MODULE].wallOfFire.hits.mv).toBe('2:1');
  });
  it('a plain exit from inside the wall takes none (it never passes through the wall)', async () => {
    const w = await world({ enemies: [['mv', 9, 3]] });
    const core = await cross(w, w.foes[0], pre(7, 3));
    expect(damaged(core)).toHaveLength(0);
  });
  it('a move that ends where it began, one that never reaches the footprint, and one inside the wall take none', async () => {
    const w = await world({ enemies: [['same', 5, 3], ['near', 6, 3], ['inside', 7, 4]] });
    const core = wallCore(w);
    await cross(w, w.foes[0], pre(5, 3), core);
    await cross(w, w.foes[1], pre(5, 3), core);
    await cross(w, w.foes[2], pre(7, 3), core);
    expect(core.applyBasicSaveDamage).not.toHaveBeenCalled();
  });
  it('a defeated creature moving across takes none', async () => {
    const w = await world({ enemies: [['dead', 9, 3, { defeated: true }]] });
    const core = await cross(w, w.foes[0], pre(5, 3));
    expect(core.applyBasicSaveDamage).not.toHaveBeenCalled();
  });
  it('a teleport takes none', async () => {
    const w = await world({ enemies: [['mv', 9, 3]] });
    const core = await cross(w, w.foes[0], pre(5, 3), wallCore(w), { pf2edcScripted: true });
    expect(core.applyBasicSaveDamage).not.toHaveBeenCalled();
  });
  it('a flyer 10 feet up crossing takes none, and so does one whose move began and ended up there', async () => {
    const w = await world({ enemies: [['fly', 9, 3, { elevation: 10 }]] });
    const core = await cross(w, w.foes[0], pre(5, 3, 10));
    expect(core.applyBasicSaveDamage).not.toHaveBeenCalled();
  });
  it('a walker that climbs to 10 feet during the move still crosses at the lower end (the lower of the two elevations counts)', async () => {
    const w = await world({ enemies: [['mv', 9, 3, { elevation: 10 }]] });
    const core = await cross(w, w.foes[0], pre(5, 3, 0));
    expect(core.applyBasicSaveDamage).toHaveBeenCalledTimes(1);
  });
  it('two walls: each hits once', async () => {
    const w = await world({ enemies: [['mv', 11, 3]], walls: [WALL, WALL_B] });
    const core = await cross(w, w.foes[0], pre(5, 3));
    expect(core.applyBasicSaveDamage).toHaveBeenCalledTimes(2);
  });
  it('the caster and an ally crossing take it too', async () => {
    const w = await world({ enemies: [['e', 15, 3]], allies: [['ally', 9, 8]] });
    at(w.caster, 9, 5);
    const core = wallCore(w);
    await cross(w, w.caster, pre(5, 5), core);
    await cross(w, w.friends[0], pre(5, 8), core);
    expect(damaged(core).map((d) => d[0])).toEqual(['caster', 'ally']);
  });
  it('a non-GM client, a non-module combat, an expired Region, a token that is not a combatant and a throwing damage call do nothing harmful', async () => {
    const w = await world({ enemies: [['mv', 9, 3]] });
    await cross(w, w.foes[0], pre(5, 3), wallCore(w, { isActiveGm: () => false }));
    await cross(w, w.foes[0], pre(5, 3), wallCore(w, { isModuleCombat: () => false }));
    await cross(w, w.foes[0], pre(5, 3), wallCore(w, { worldTime: () => 1060 }));
    const stranger = tokenOf(w.foes[0], w.scene);
    stranger.id = 'nobody';
    const core = wallCore(w);
    await runWallCrossing(w.combat, stranger, pre(5, 3), core, {});
    expect(core.applyBasicSaveDamage).not.toHaveBeenCalled();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const boom = wallCore(w, { applyBasicSaveDamage: vi.fn().mockRejectedValue(new Error('boom')) });
    await expect(cross(w, w.foes[0], pre(5, 3), boom)).resolves.toBeTruthy();
  });
});

describe('registerWallOfFireHooks', () => {
  const fakeHooks = () => { const on = {}; return { on: (name, fn) => { on[name] = fn; }, handlers: on }; };
  const gameCombats = (w) => { globalThis.game.combats = Object.assign([w.combat], { contents: [w.combat] }); };

  it('preUpdateToken stashes the pre-move position and updateToken runs the crossing from it', async () => {
    const w = await world({ enemies: [['mv', 5, 3]] });
    gameCombats(w);
    const core = wallCore(w);
    const hooks = fakeHooks();
    registerWallOfFireHooks(hooks, core);
    expect(Object.keys(hooks.handlers).sort()).toEqual(['preUpdateToken', 'updateToken']);
    const doc = tokenOf(w.foes[0], w.scene);
    hooks.handlers.preUpdateToken(doc, { x: 9 * G });
    Object.assign(doc, { x: 9 * G }); // the document is already updated in updateToken
    await hooks.handlers.updateToken(doc, { x: 9 * G }, {}, 'u1');
    expect(damaged(core)).toEqual([['mv', '(4d6)[fire]', 'failure']]);
    await hooks.handlers.updateToken(doc, { x: 9 * G }, {}, 'u1'); // a repeated hook with no stashed position: nothing
    expect(core.applyBasicSaveDamage).toHaveBeenCalledTimes(1);
  });
  // #3178: v14 fires updateToken when a move STARTS; the token document still holds the old position until the animation lands (live capture,
  // #2586: `{ x, _movementHistory: [{x, y, action: 'walk', movementId, ...}], _id }` in pixels, no y when only x changed).
  const livePayload = (id, x, y) => ({ x, _movementHistory: [{ x, y, action: 'walk', movementId: 'm1' }], _id: id });
  it('a stale document: the payload destination across the wall triggers the crossing, once', async () => {
    const w = await world({ enemies: [['mv', 5, 3]] });
    gameCombats(w);
    const core = wallCore(w);
    const hooks = fakeHooks();
    registerWallOfFireHooks(hooks, core);
    const doc = tokenOf(w.foes[0], w.scene); // the document stays at (5,3)
    hooks.handlers.preUpdateToken(doc, livePayload('mv', 9 * G, 3 * G));
    await hooks.handlers.updateToken(doc, livePayload('mv', 9 * G, 3 * G), {}, 'u1');
    expect(damaged(core)).toEqual([['mv', '(4d6)[fire]', 'failure']]);
  });
  it('a stale document: the payload destination on the same side of the wall triggers nothing', async () => {
    const w = await world({ enemies: [['mv', 5, 3]] });
    gameCombats(w);
    const core = wallCore(w);
    const hooks = fakeHooks();
    registerWallOfFireHooks(hooks, core);
    const doc = tokenOf(w.foes[0], w.scene);
    hooks.handlers.preUpdateToken(doc, livePayload('mv', 5 * G, 6 * G));
    await hooks.handlers.updateToken(doc, livePayload('mv', 5 * G, 6 * G), {}, 'u1');
    expect(core.applyBasicSaveDamage).not.toHaveBeenCalled();
  });
  it('lastSeen holds the destination: the next move (the document now landed) starts from where the token really was', async () => {
    const w = await world({ enemies: [['mv', 5, 3]] });
    gameCombats(w);
    const core = wallCore(w);
    const hooks = fakeHooks();
    registerWallOfFireHooks(hooks, core);
    snapshotWallPositions(w.combat);
    const doc = tokenOf(w.foes[0], w.scene);
    await hooks.handlers.updateToken(doc, livePayload('mv', 9 * G, 3 * G), {}, 'player1'); // first move: stale document, crosses
    expect(core.applyBasicSaveDamage).toHaveBeenCalledTimes(1);
    doc.x = 9 * G; // the first move landed
    await hooks.handlers.updateToken(doc, livePayload('mv', 11 * G, 3 * G), {}, 'player1'); // second move, stale again: (9,3) to (11,3) never crosses
    expect(core.applyBasicSaveDamage).toHaveBeenCalledTimes(1);
    doc.x = 11 * G;
    await hooks.handlers.updateToken(doc, livePayload('mv', 5 * G, 3 * G), {}, 'player1'); // and walking back from (11,3) crosses again
    expect(core.applyBasicSaveDamage).toHaveBeenCalledTimes(2);
  });
  it('a newer payload for a move that never landed replaces the earlier destination', async () => {
    const w = await world({ enemies: [['mv', 5, 3]] });
    gameCombats(w);
    const core = wallCore(w);
    const hooks = fakeHooks();
    registerWallOfFireHooks(hooks, core);
    snapshotWallPositions(w.combat);
    const doc = tokenOf(w.foes[0], w.scene); // never lands: stays at (5,3)
    await hooks.handlers.updateToken(doc, livePayload('mv', 5 * G, 6 * G), {}, 'player1'); // same side: nothing
    await hooks.handlers.updateToken(doc, livePayload('mv', 9 * G, 6 * G), {}, 'player1'); // from (5,6) to (9,6): crosses
    expect(core.applyBasicSaveDamage).toHaveBeenCalledTimes(1);
  });
  it('a plain {x, y} update with the document already at the destination behaves as before', async () => {
    const w = await world({ enemies: [['mv', 5, 3]] });
    gameCombats(w);
    const core = wallCore(w);
    const hooks = fakeHooks();
    registerWallOfFireHooks(hooks, core);
    const doc = tokenOf(w.foes[0], w.scene);
    hooks.handlers.preUpdateToken(doc, { x: 9 * G, y: 3 * G });
    Object.assign(doc, { x: 9 * G, y: 3 * G });
    await hooks.handlers.updateToken(doc, { x: 9 * G, y: 3 * G }, {}, 'u1');
    expect(damaged(core)).toEqual([['mv', '(4d6)[fire]', 'failure']]);
  });
  it('a teleport option, a change that is not a move, and a non-GM client run nothing', async () => {
    const w = await world({ enemies: [['mv', 5, 3]] });
    gameCombats(w);
    const core = wallCore(w);
    const hooks = fakeHooks();
    registerWallOfFireHooks(hooks, core);
    const doc = tokenOf(w.foes[0], w.scene);
    hooks.handlers.preUpdateToken(doc, { x: 9 * G });
    Object.assign(doc, { x: 9 * G });
    await hooks.handlers.updateToken(doc, { x: 9 * G }, { pf2edcScripted: true }, 'u1');
    hooks.handlers.preUpdateToken(doc, { name: 'renamed' }); // no x, y or elevation
    await hooks.handlers.updateToken(doc, { name: 'renamed' }, {}, 'u1');
    expect(core.applyBasicSaveDamage).not.toHaveBeenCalled();
    const gmless = wallCore(w, { isActiveGm: () => false });
    const hooks2 = fakeHooks();
    registerWallOfFireHooks(hooks2, gmless);
    hooks2.handlers.preUpdateToken(doc, { x: 5 * G });
    await hooks2.handlers.updateToken(doc, { x: 5 * G }, {}, 'u1');
    expect(gmless.applyBasicSaveDamage).not.toHaveBeenCalled();
  });
  it('a move by a client whose preUpdateToken this GM never saw (a player moving their own token) is read from the last snapshot', async () => {
    const w = await world({ enemies: [['mv', 5, 3]] });
    gameCombats(w);
    const core = wallCore(w);
    const hooks = fakeHooks();
    registerWallOfFireHooks(hooks, core);
    snapshotWallPositions(w.combat); // taken at the start of the turn
    const doc = tokenOf(w.foes[0], w.scene);
    Object.assign(doc, { x: 9 * G });
    await hooks.handlers.updateToken(doc, { x: 9 * G }, {}, 'player1'); // no preUpdateToken reached this client
    expect(damaged(core)).toEqual([['mv', '(4d6)[fire]', 'failure']]);
    Object.assign(doc, { x: 5 * G }); // walking back is a second crossing from the position the first move ended at
    await hooks.handlers.updateToken(doc, { x: 5 * G }, {}, 'player1');
    expect(core.applyBasicSaveDamage).toHaveBeenCalledTimes(2);
  });
});
