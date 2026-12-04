// tests/aura-linked-save-turn.test.mjs
import { describe, it, expect, vi } from 'vitest';
import {
  oncePerTurnGuard,
  recordUse,
  resolveImmuneUntil,
  roundTurnReached,
  findDisguiseEffect,
  runCounteractStep,
} from '../scripts/aura-linked-save.mjs';

// #1097: the once-per-turn limit, the source-turn immunity window and
// Giylea's counteract -- the pure half (the executor wiring is covered in
// tests/dungeon-combat-npc-save-outcomes.test.mjs).
describe('oncePerTurnGuard / recordUse', () => {
  it('refuses a second use on the same target, allows another target and an empty state', () => {
    const state = recordUse({ usedOnTargets: {} }, 'Focus Beauty', 'pc1');
    expect(oncePerTurnGuard(state, 'Focus Beauty', 'pc1')).toEqual({ allowed: false });
    expect(oncePerTurnGuard(state, 'Focus Beauty', 'pc2')).toEqual({ allowed: true });
    expect(oncePerTurnGuard(state, 'Focus Gaze', 'pc1')).toEqual({ allowed: true });
    expect(oncePerTurnGuard({}, 'Focus Beauty', 'pc1')).toEqual({ allowed: true });
  });

  it('recordUse never mutates its input and never duplicates a target', () => {
    const before = { usedOnTargets: { 'Focus Beauty': ['pc1'] } };
    const after = recordUse(before, 'Focus Beauty', 'pc2');
    expect(before.usedOnTargets['Focus Beauty']).toEqual(['pc1']);
    expect(after.usedOnTargets['Focus Beauty']).toEqual(['pc1', 'pc2']);
    expect(recordUse(after, 'Focus Beauty', 'pc2').usedOnTargets['Focus Beauty']).toEqual(['pc1', 'pc2']);
  });
});

describe('resolveImmuneUntil / roundTurnReached', () => {
  const combatOf = (turnIds, round, turn) => ({ round, turn, turns: turnIds.map((id) => ({ id })) });
  it('"untilSourceNextTurn" is the start of the source\'s next turn', () => {
    // The source acts now (its own turn): next start is the next round.
    expect(resolveImmuneUntil('untilSourceNextTurn', { combat: combatOf(['q', 'a', 'b'], 1, 0), source: { id: 'q' } })).toEqual({ roundTurn: { round: 2, turn: 0 } });
    // The source acts later this round.
    expect(resolveImmuneUntil('untilSourceNextTurn', { combat: combatOf(['a', 'b', 'q'], 1, 0), source: { id: 'q' } })).toEqual({ roundTurn: { round: 1, turn: 2 } });
    // The source already acted this round.
    expect(resolveImmuneUntil('untilSourceNextTurn', { combat: combatOf(['q', 'a', 'b'], 3, 2), source: { id: 'q' } })).toEqual({ roundTurn: { round: 4, turn: 0 } });
  });

  it('is nothing for no value or an unknown source', () => {
    expect(resolveImmuneUntil(null, { combat: combatOf(['q'], 1, 0), source: { id: 'q' } })).toBeNull();
    expect(resolveImmuneUntil('untilSourceNextTurn', { combat: combatOf(['a'], 1, 0), source: { id: 'q' } })).toBeNull();
  });

  it('an expiry is reached exactly at the start of that turn', () => {
    const expiry = { round: 2, turn: 0 };
    expect(roundTurnReached({ round: 1, turn: 3 }, expiry)).toBe(false);
    expect(roundTurnReached({ round: 2, turn: 0 }, expiry)).toBe(true);
    expect(roundTurnReached({ round: 2, turn: 1 }, expiry)).toBe(true);
    expect(roundTurnReached({ round: 3, turn: 0 }, expiry)).toBe(true);
    expect(roundTurnReached({ round: 1, turn: 0 }, null)).toBe(true);
  });
});

describe('findDisguiseEffect', () => {
  const effect = (slug, traits = []) => ({ slug, system: { traits: { value: traits } } });
  const actorWith = (...effects) => ({ itemTypes: { effect: effects } });
  it('picks a polymorph-trait effect first, a disguise-named slug second, else null', () => {
    const poly = effect('spell-effect-fiery-body', ['polymorph']);
    const named = effect('spell-effect-illusory-disguise', ['illusion']);
    expect(findDisguiseEffect(actorWith(named, poly))).toBe(poly);
    expect(findDisguiseEffect(actorWith(named))).toBe(named);
    expect(findDisguiseEffect(actorWith(effect('spell-effect-bless', ['mental'])))).toBeNull();
    expect(findDisguiseEffect(actorWith())).toBeNull();
    expect(findDisguiseEffect(null)).toBeNull();
  });
});

describe('runCounteractStep', () => {
  const disguise = { slug: 'spell-effect-illusory-disguise', system: { traits: { value: ['polymorph'] } }, level: 3 };
  const target = { actor: { itemTypes: { effect: [disguise] } } };
  const make = (counteracted) => ({
    resolveDc: vi.fn(async () => 25),
    resolveRank: vi.fn(async () => 2),
    rollCounteract: vi.fn(() => ({ roll: 10, total: 39, degree: 'success', counteracted })),
    removeEffect: vi.fn(async () => {}),
  });
  const counteract = { rank: 8, modifier: 29, targets: 'disguise' };

  it('counteracts the disguise with the stated modifier and rank, removing it on success', async () => {
    const deps = make(true);
    const result = await runCounteractStep({ source: {}, target, counteract, deps });
    expect(deps.rollCounteract).toHaveBeenCalledWith(expect.objectContaining({ modifier: 29, dc: 25, counteractorRank: 8, targetRank: 2 }));
    expect(deps.removeEffect).toHaveBeenCalledWith(disguise);
    expect(result).toMatchObject({ performed: true, removed: true });
    expect(result.note).toMatch(/counteracted/);
  });

  it('leaves the disguise on a failed counteract', async () => {
    const deps = make(false);
    const result = await runCounteractStep({ source: {}, target, counteract, deps });
    expect(deps.removeEffect).not.toHaveBeenCalled();
    expect(result).toMatchObject({ performed: true, removed: false });
  });

  it('notes that there was nothing to counteract', async () => {
    const deps = make(true);
    const result = await runCounteractStep({ source: {}, target: { actor: { itemTypes: { effect: [] } } }, counteract, deps });
    expect(deps.rollCounteract).not.toHaveBeenCalled();
    expect(result).toEqual({ performed: false, removed: false, note: expect.stringMatching(/nothing to counteract/i) });
  });

  it('an unknown DC is a GM note, not a guess', async () => {
    const deps = { ...make(true), resolveDc: vi.fn(async () => null) };
    const result = await runCounteractStep({ source: {}, target, counteract, deps });
    expect(deps.rollCounteract).not.toHaveBeenCalled();
    expect(result).toMatchObject({ performed: false, removed: false });
    expect(result.note).toMatch(/by hand/);
  });

  it('never throws', async () => {
    const deps = { ...make(true), removeEffect: vi.fn(async () => { throw new Error('nope'); }) };
    const result = await runCounteractStep({ source: {}, target, counteract, deps });
    expect(result.removed).toBe(false);
    expect(result.note).toMatch(/by hand/);
  });
});
