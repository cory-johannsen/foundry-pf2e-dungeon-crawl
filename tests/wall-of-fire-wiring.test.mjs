import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { applyAgentDecision, getPendingAgentTurn, runSaveOutcomeTurnStart, WALL_OF_FIRE_CORE } from '../scripts/dungeon-combat.mjs';
import { registerWallOfFireHooks } from '../scripts/wall-of-fire-execute.mjs';
import { setWallTable } from '../scripts/wall-of-fire.mjs';
import { sweepExpiredSpellRegions, removeCombatSpellRegions } from '../scripts/spell-region.mjs';
import { spellFireRegionSources } from '../scripts/fire-sources.mjs';
import { installGlobals, makeStrike, makeWeapon } from './helpers/feat-execution-fixture.mjs';
import { installCaster } from './helpers/reaction-wiring-stubs.mjs';
import { realWallSpell, wallWorld, WALL_TABLE, MODULE, G } from './helpers/wall-of-fire-fixture.mjs';

// #1991, Task 4: the REAL path. An AI caster with the real pf2e 8.7.2 Wall of Fire: getPendingAgentTurn offers it (the real vocabulary), applyAgentDecision
// casts it (the real dispatch, castSpellEntry, the Region), the real turn-start entry (runSaveOutcomeTurnStart) and the real updateToken
// hook (registered with the real WALL_OF_FIRE_CORE) damage creatures, and the real spell-Region sweep and combat-end removal end it.
const PICKS = [{ type: 'feat', slug: 'wall-of-fire', targetId: null, rationale: 'split them' }];

class DamageRoll {
  constructor(formula) { this.formula = formula; this.total = 14; }
  async evaluate() { return this; }
  async alter() { return this; }
}

function board({ live = false, picks = PICKS, spell = realWallSpell({ live }) } = {}) {
  const w = wallWorld({ spell, live, picks, allies: [['ally', 3, 5]] });
  w.caster.actor.itemTypes.action = [];
  w.caster.actor.system.actions = [makeStrike(makeWeapon({ id: 'w', slug: 'staff' }))];
  w.caster.actor.getActiveTokens = () => [{}];
  w.caster.combat = w.combat;
  w.combat.nextTurn = vi.fn(async () => {}); // the 3-action cast spends the turn
  for (const foe of [...w.foes, ...w.friends]) {
    Object.assign(foe.actor, { getCondition: () => null, armorClass: { value: 18 }, size: 'med', isImmuneTo: () => false });
    foe.toggleDefeated = vi.fn(async () => {});
  }
  globalThis.game.users = { activeGM: { isSelf: true } };
  globalThis.game.scenes = { viewed: w.scene };
  globalThis.game.combats = Object.assign([w.combat], { contents: [w.combat], has: (id) => id === w.combat.id, get: (id) => (id === w.combat.id ? w.combat : undefined) });
  globalThis.canvas = { templates: { get: () => undefined } };
  return w;
}
const offered = async (w) => (await getPendingAgentTurn(w.combat)).candidates.find((c) => c.kind === 'wallOfFire');
const cast = async (w) => {
  const candidate = await offered(w);
  expect(candidate, 'the wall must be a candidate').toBeTruthy();
  const result = await applyAgentDecision(w.combat, 'caster', candidate.id, 'r');
  return { candidate, result };
};
const hooksOf = () => { const on = {}; registerWallOfFireHooks({ on: (n, f) => { on[n] = f; } }, WALL_OF_FIRE_CORE); return on; };
const hit = (c) => c.actor.applyDamage.mock.calls.map((x) => x[0].damage.formula);

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: () => undefined };
  globalThis.CONFIG.Dice = { rolls: [DamageRoll] };
  installCaster({ dc: 24, level: 4 });
  setWallTable(WALL_TABLE);
});
afterEach(() => { setWallTable(null); vi.restoreAllMocks(); });

describe('the AI casts Wall of Fire through the real path', () => {
  it.each([[false], [true]])('offers it (live shape %s), casts it, places one Region the fire-source reader sees', async (live) => {
    const w = board({ live });
    const { candidate } = await cast(w);
    expect(candidate).toMatchObject({ id: 'feat:wf1', kind: 'wallOfFire', cost: 3, spellId: 'wf1', entryId: 'e1' });
    expect(w.entry.cast).toHaveBeenCalledOnce();
    expect(w.regions).toHaveLength(1);
    expect(w.regions[0].flags[MODULE].spellRegion).toMatchObject({ endsWithCombat: true, expiresAtWorldTime: 1060 });
    expect(w.regions[0].flags[MODULE].wallOfFire).toMatchObject({ casterId: 'caster', rank: 4, damage: '(4d6)[fire]' });
    expect(spellFireRegionSources(w.scene)).toEqual([expect.objectContaining({ kind: 'spellFire', regionId: w.regions[0].id, lit: true })]);
  });
  it('a spell outside the table (a changed text) is not offered, while the same board with the real text offers it', async () => {
    const spell = realWallSpell();
    spell.system.description.value += '<p>Changed.</p>';
    expect(await offered(board({ spell }))).toBeUndefined();
    expect(await offered(board())).toBeTruthy();
  });
  it('a turn start inside the wall hurts the creature once, through the real turn-start entry and the real damage path', async () => {
    const w = board();
    await cast(w);
    const inside = w.foes[0]; // (9,4): the wall runs up its column
    w.combat.round = 2;
    w.combat.turn = 1;
    w.combat.combatant = inside;
    await runSaveOutcomeTurnStart(w.combat);
    await runSaveOutcomeTurnStart(w.combat);
    expect(hit(inside)).toEqual(['(4d6)[fire]']);
    expect(hit(w.caster)).toEqual([]);
  });
  it('a creature that crosses the wall is hurt by the registered updateToken hook; a teleport is not', async () => {
    const w = board();
    await cast(w);
    const hooks = hooksOf();
    const ally = w.friends[0];
    const doc = { id: ally.token.id, x: ally.token.x, y: ally.token.y, width: 1, height: 1, elevation: 0, parent: w.scene };
    hooks.preUpdateToken(doc, { x: 12 * G });
    Object.assign(ally.token, { x: 12 * G });
    Object.assign(doc, { x: 12 * G });
    await hooks.updateToken(doc, { x: 12 * G }, {}, 'u1');
    expect(hit(ally)).toEqual(['(4d6)[fire]']);
    hooks.preUpdateToken(doc, { x: 3 * G });
    Object.assign(doc, { x: 3 * G });
    await hooks.updateToken(doc, { x: 3 * G }, { pf2edcScripted: true }, 'u1');
    expect(hit(ally)).toHaveLength(1);
  });
  it('the wall ends: swept at expiry by the real sweep, removed at combat end by the real removal', async () => {
    const w = board();
    await cast(w);
    expect(await sweepExpiredSpellRegions(w.scene, 1059)).toBe(0);
    expect(await sweepExpiredSpellRegions(w.scene, 1060)).toBe(1);
    const w2 = board();
    await cast(w2);
    expect(await removeCombatSpellRegions(w2.scene)).toBe(1);
  });
  it('a failed Region creation still resolves the cast', async () => {
    const w = board();
    const orig = w.scene.createEmbeddedDocuments;
    w.scene.createEmbeddedDocuments = vi.fn(async (type, docs) => { if (type === 'Region') throw new Error('permission denied'); return orig(type, docs); });
    await cast(w);
    expect(w.entry.cast).toHaveBeenCalledOnce();
    expect(w.regions).toHaveLength(0);
  });
});

// The dispatcher's reading (b): the text says a creature that "crosses the wall or is occupying the wall's area at the start of its turn" takes the damage.
// A move that ENTERS the wall's area or passes THROUGH it counts; a plain EXIT (inside to outside) is not crossing; inside to inside is not either.
describe.each([[false], [true]])('moves against the cast wall, through the real updateToken hook (live shape %s)', (live) => {
  const run = async (elevation = 0) => {
    const w = board({ live });
    await cast(w);
    const hooks = hooksOf();
    const ally = w.friends[0]; // starts at (3,5); the wall is the column x = 900..1000
    ally.token.elevation = elevation;
    const move = async (gx, gy, options = {}) => {
      const doc = { id: ally.token.id, x: ally.token.x, y: ally.token.y, width: 1, height: 1, elevation, parent: w.scene };
      hooks.preUpdateToken(doc, { x: gx * G, y: gy * G });
      Object.assign(ally.token, { x: gx * G, y: gy * G });
      Object.assign(doc, { x: gx * G, y: gy * G });
      await hooks.updateToken(doc, { x: gx * G, y: gy * G }, options, 'u1');
    };
    return { w, ally, move };
  };
  it('a move that enters the wall takes the damage once', async () => {
    const { ally, move } = await run();
    await move(9, 5);
    expect(hit(ally)).toEqual(['(4d6)[fire]']);
  });
  it('a move that passes through the wall takes the damage once', async () => {
    const { ally, move } = await run();
    await move(12, 5);
    expect(hit(ally)).toEqual(['(4d6)[fire]']);
  });
  it('a plain exit from inside the wall takes none', async () => {
    const { ally, move } = await run();
    ally.token.x = 9 * G; // it began its move inside the wall
    await move(12, 5);
    expect(hit(ally)).toEqual([]);
  });
  it('a move from inside the wall to inside it takes none', async () => {
    const { ally, move } = await run();
    ally.token.x = 9 * G;
    await move(9, 6);
    expect(hit(ally)).toEqual([]);
  });
  it('an exit, then a re-entry in a later move, takes the damage for the re-entry', async () => {
    const { ally, move } = await run();
    ally.token.x = 9 * G;
    await move(12, 5);
    expect(hit(ally)).toEqual([]);
    await move(9, 5);
    expect(hit(ally)).toEqual(['(4d6)[fire]']);
  });
  it('a teleport is still skipped', async () => {
    const { ally, move } = await run();
    await move(12, 5, { pf2edcScripted: true });
    expect(hit(ally)).toEqual([]);
  });
  it('the elevation rule is unchanged: a creature at 10 ft passes through unhurt', async () => {
    const { ally, move } = await run(10);
    await move(12, 5);
    expect(hit(ally)).toEqual([]);
  });
});

describe('module.mjs wiring', () => {
  const src = readFileSync(new URL('../scripts/module.mjs', import.meta.url), 'utf8');
  it('registers the hooks from WALL_OF_FIRE_CORE and loads the table at ready', () => {
    expect(src).toMatch(/safeRegister\("registerWallOfFireHooks", \(\) => registerWallOfFireHooks\(Hooks, WALL_OF_FIRE_CORE\)\)/);
    expect(src).toMatch(/Hooks\.once\("ready", \(\) => loadWallTable\(\)\)/);
  });
});
