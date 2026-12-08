// tests/dungeon-combat-npc-telepathic-stride-execute.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { executeNpcSelfCandidate } from '../scripts/dungeon-combat.mjs';
import { bestMoveMode } from '../scripts/hear-and-understand.mjs';
import { installGlobals, makeCombatant, makeCombat } from './helpers/feat-execution-fixture.mjs';

// #1772: executeNpcSelfCandidate's telepathicStride branch (Tactician of Cocytus).
const fx = JSON.parse(readFileSync(new URL('./fixtures/npc-hear-command-items.json', import.meta.url), 'utf8'));

function tactician() {
  return {
    ...structuredClone(fx.tactician.item), id: 'tc1', slug: 'tactician-of-cocytus', uuid: 'Actor.gel.Item.tc1',
    getOriginData: () => ({ rollOptions: [] }),
    update: vi.fn(async () => {}),
    toMessage: vi.fn(async () => {}),
  };
}
function devil(id, gx, gy, speeds = { land: { value: 30 } }) {
  const c = makeCombatant({ id, gx, gy, disposition: -1 });
  c.actor.name = 'Imp';
  c.actor.system.traits.value = ['devil', 'evil'];
  c.actor.system.movement.speeds = speeds;
  c.actor.itemTypes.melee = [];
  return c;
}
function foe(id, gx, gy) {
  const c = makeCombatant({ id, gx, gy, disposition: 1 });
  c.actor.itemTypes.melee = [];
  return c;
}

beforeEach(() => installGlobals());

function setup({ allies = [devil('d1', 3, 1), devil('d2', 4, 1)], foes = [foe('h1', 9, 1), foe('h2', 6, 3)] } = {}) {
  const item = tactician();
  const gel = makeCombatant({ id: 'gel', gx: 1, gy: 1, disposition: -1 });
  gel.actor.name = 'Gelugon';
  gel.actor.system.traits.value = ['devil', 'evil'];
  gel.actor.system.details = { languages: { value: ['diabolic'], details: 'telepathy 100 feet' } };
  gel.actor.items = [item];
  gel.actor.itemTypes.action = [item];
  gel.actor.itemTypes.melee = [];
  const combat = makeCombat(gel, [...allies, ...foes], { picks: [] });
  combat.turns = [gel, ...allies, ...foes];
  return { gel, allies, foes, combat };
}
const pick = { type: 'npcSelf', family: 'telepathicStride', itemId: 'tc1', targetId: null };
const run = (ctx, strideFn) => executeNpcSelfCandidate(ctx.combat, ctx.gel, pick, { strideFn });

describe('applyNpcTelepathicStride (#1772)', () => {
  it('strides each qualifying ally once toward its nearest opponent', async () => {
    const ctx = setup();
    const strideFn = vi.fn(async () => 'moved');
    const result = await run(ctx, strideFn);
    expect(result.performed).toBe(true);
    expect(strideFn).toHaveBeenCalledTimes(2);
    const [, mover1, posture1, target1, opts1] = strideFn.mock.calls[0];
    expect(mover1.id).toBe('d1');
    expect(posture1).toBe('approach');
    expect(target1.id).toBe('h2');
    expect(opts1).toMatchObject({ mode: 'land' });
    expect(strideFn.mock.calls[1][3].id).toBe('h2');
    expect(strideFn.mock.calls.every((c) => c[1].id !== 'gel')).toBe(true);
  });

  it('a flyer-only ally uses fly', async () => {
    const ctx = setup({ allies: [devil('d1', 3, 1, { land: { value: 0 }, fly: { value: 40 } })] });
    const strideFn = vi.fn(async () => 'moved');
    await run(ctx, strideFn);
    expect(strideFn.mock.calls[0][4]).toMatchObject({ mode: 'fly' });
  });

  it('an ally that throws does not stop the next', async () => {
    const ctx = setup();
    const strideFn = vi.fn(async (c, mover) => {
      if (mover.id === 'd1') throw new Error('boom');
      return 'moved';
    });
    const result = await run(ctx, strideFn);
    expect(strideFn).toHaveBeenCalledTimes(2);
    expect(result.performed).toBe(true);
    expect(result.gmNote).toMatch(/d1/);
  });

  it('spends nothing when every ally is skipped, with a GM-visible line', async () => {
    const ctx = setup();
    const strideFn = vi.fn(async () => 'no-route');
    const result = await run(ctx, strideFn);
    expect(result.performed).toBe(false);
    expect(result.gmNote).toMatch(/d1/);
  });

  it('counts a disrupted move as performed', async () => {
    const ctx = setup({ allies: [devil('d1', 3, 1)] });
    const result = await run(ctx, vi.fn(async () => 'disrupted'));
    expect(result.performed).toBe(true);
  });
});

describe('bestMoveMode', () => {
  it('prefers land on a tie, fly when fastest, null with none', () => {
    expect(bestMoveMode({ land: { value: 30 }, fly: { value: 30 } })).toBe('land');
    expect(bestMoveMode({ land: { value: 25 }, fly: { value: 40 } })).toBe('fly');
    expect(bestMoveMode({ land: { value: 0 }, burrow: { value: 10 } })).toBe('burrow');
    expect(bestMoveMode({})).toBeNull();
    expect(bestMoveMode(undefined)).toBeNull();
  });
});
