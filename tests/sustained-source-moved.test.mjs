// #1626: Hypnosis tracks the naga's movement by event.
import { describe, it, expect, vi } from 'vitest';
import { pendingMoveMarks, cellChanged, readSustaining } from '../scripts/sustained-effects.mjs';
import { markSustainedSourceMoved } from '../scripts/dungeon-combat.mjs';
import { flagActor } from './helpers/flag-actor.mjs';

const G = 100;
const hypnosis = (over = {}) => ({
  abilityName: 'Hypnosis', abilitySlug: 'hypnosis', sourceCombatantId: 'src', targets: [{ id: 'v1' }],
  compulsion: { kind: 'moveToward', stayWithin: 30, onlyIfSourceMoved: true, endsOnAttack: true },
  sourceMoved: false, ...over,
});
const melody = () => hypnosis({ abilitySlug: 'haunting-melody', compulsion: { kind: 'moveToward', criticalFailureOnly: true, endsOnAttack: true } });

function setup({ entry = hypnosis(), slug = 'hypnosis', gm = true } = {}) {
  const actor = flagActor(entry ? { sustaining: { [slug]: entry } } : {});
  const victim = { id: 'v1', tokenId: 'vt', actor: flagActor() };
  const combat = {
    scene: { grid: { size: G } },
    combatants: [{ id: 'src', tokenId: 'srcTok', actor }, victim],
  };
  const deps = { isActiveGm: () => gm, combat: () => combat, previousPosition: () => ({ x: 0, y: 0 }) };
  return { actor, combat, deps };
}
const tok = (id = 'srcTok', x = G, y = 0) => ({ id, x, y });

describe('cellChanged', () => {
  it('compares rounded grid cells', () => {
    expect(cellChanged({ x: 0, y: 0 }, { x: G, y: 0 }, G)).toBe(true);
    expect(cellChanged({ x: 0, y: 0 }, { x: 0, y: 2 * G }, G)).toBe(true);
    expect(cellChanged({ x: 0, y: 0 }, { x: 20, y: -10 }, G)).toBe(false);
    expect(cellChanged({ x: 0, y: 0 }, { x: 0, y: 0 }, G)).toBe(false);
  });
  it('non-finite input is not a change', () => {
    expect(cellChanged({ x: 0, y: 0 }, { x: NaN, y: 0 }, G)).toBe(false);
    expect(cellChanged(null, { x: 0, y: 0 }, G)).toBe(false);
    expect(cellChanged({ x: 0, y: 0 }, { x: 0, y: 0 }, 0)).toBe(false);
  });
});

describe('pendingMoveMarks', () => {
  it('lists onlyIfSourceMoved records not yet marked', () => {
    const actor = flagActor({ sustaining: { hypnosis: hypnosis(), done: hypnosis({ sourceMoved: true }), absent: hypnosis({ sourceMoved: undefined }), 'haunting-melody': melody() } });
    expect(pendingMoveMarks(actor).sort()).toEqual(['absent', 'hypnosis']);
  });
  it('is empty for an actor with no record', () => {
    expect(pendingMoveMarks(flagActor())).toEqual([]);
    expect(pendingMoveMarks(null)).toEqual([]);
  });
});

describe('markSustainedSourceMoved', () => {
  it('a cell move marks the record once; later moves write nothing', async () => {
    const { actor, deps } = setup();
    const spy = vi.spyOn(actor, 'update');
    expect(await markSustainedSourceMoved(tok(), { x: G }, deps)).toBe(1);
    expect(readSustaining(actor).hypnosis.sourceMoved).toBe(true);
    expect(await markSustainedSourceMoved(tok('srcTok', 2 * G), { x: 2 * G }, deps)).toBe(0);
    expect(spy).toHaveBeenCalledTimes(1);
  });
  it('stepping away and back marks on the first step', async () => {
    const { actor, deps } = setup();
    expect(await markSustainedSourceMoved(tok('srcTok', G), { x: G }, deps)).toBe(1);
    expect(await markSustainedSourceMoved(tok('srcTok', 0), { x: 0 }, { ...deps, previousPosition: () => ({ x: G, y: 0 }) })).toBe(0);
    expect(readSustaining(actor).hypnosis.sourceMoved).toBe(true);
  });
  it('a sub-cell nudge writes nothing', async () => {
    const { actor, deps } = setup();
    expect(await markSustainedSourceMoved(tok('srcTok', 20, 10), { x: 20, y: 10 }, deps)).toBe(0);
    expect(readSustaining(actor).hypnosis.sourceMoved).toBe(false);
  });
  it('a non-position change writes nothing', async () => {
    const { actor, deps } = setup();
    expect(await markSustainedSourceMoved(tok(), { elevation: 5 }, deps)).toBe(0);
    expect(readSustaining(actor).hypnosis.sourceMoved).toBe(false);
  });
  it('no record, or a compulsion without onlyIfSourceMoved, writes nothing', async () => {
    const none = setup({ entry: null });
    expect(await markSustainedSourceMoved(tok(), { x: G }, none.deps)).toBe(0);
    const mel = setup({ entry: melody(), slug: 'haunting-melody' });
    const spy = vi.spyOn(mel.actor, 'update');
    expect(await markSustainedSourceMoved(tok(), { x: G }, mel.deps)).toBe(0);
    expect(spy).not.toHaveBeenCalled();
  });
  it('a non-active GM writes nothing', async () => {
    const { actor, deps } = setup({ gm: false });
    expect(await markSustainedSourceMoved(tok(), { x: G }, deps)).toBe(0);
    expect(readSustaining(actor).hypnosis.sourceMoved).toBe(false);
  });
  it('a token that is not a source (a target) writes nothing', async () => {
    const { actor, deps } = setup();
    expect(await markSustainedSourceMoved(tok('vt'), { x: G }, deps)).toBe(0);
    expect(readSustaining(actor).hypnosis.sourceMoved).toBe(false);
  });
  it('swallows a failing lookup or write and returns 0', async () => {
    const { deps } = setup();
    expect(await markSustainedSourceMoved(tok(), { x: G }, { ...deps, combat: () => { throw new Error('boom'); } })).toBe(0);
    const s = setup();
    s.actor.update = async () => { throw new Error('write failed'); };
    expect(await markSustainedSourceMoved(tok(), { x: G }, s.deps)).toBe(0);
  });
});
