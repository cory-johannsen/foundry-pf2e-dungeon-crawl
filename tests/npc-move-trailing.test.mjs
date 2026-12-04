// tests/npc-move-trailing.test.mjs
import { describe, it, expect, vi } from 'vitest';
import { applyGrabOnHit, applyChargeExtraDamage, releaseExpiredGrab, splitStrides, runStrideStrikes, runStrideStrikeChain, applyPostHitSave, applyStrikeDamageBonus, doubleOnCrit } from '../scripts/npc-move-trailing.mjs';

// #1038: Impaling Charge's grab and extra damage (real compendium text,
// Narwhal), plus the grab's expiry at the start of the grabber's turn.
const plan = { grabOnHit: { escapeDc: 20, untilNextTurn: true } };
const makeTarget = () => ({ name: 'Rogue', actor: { increaseCondition: vi.fn().mockResolvedValue(undefined), applyDamage: vi.fn().mockResolvedValue(undefined) }, token: {} });

describe('applyGrabOnHit (#1038)', () => {
  it.each(['success', 'criticalSuccess'])('grabs on a %s, recording an expiring grab with the Escape DC', async (outcome) => {
    const target = makeTarget();
    const record = vi.fn().mockResolvedValue(undefined);
    const combat = {};
    const mover = { id: 'n1' };
    const result = await applyGrabOnHit(combat, mover, target, outcome, plan, { recordGrab: record });
    expect(target.actor.increaseCondition).toHaveBeenCalledWith('grabbed');
    expect(record).toHaveBeenCalledWith(combat, mover, target, { expiresOnGrabberTurn: true, escapeDc: 20 });
    expect(result.grabbed).toBe(true);
    expect(result.note).toContain('Escape DC 20');
  });

  it.each(['failure', 'criticalFailure', null])('does nothing on a %s', async (outcome) => {
    const target = makeTarget();
    const record = vi.fn();
    const result = await applyGrabOnHit({}, {}, target, outcome, plan, { recordGrab: record });
    expect(target.actor.increaseCondition).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
    expect(result.grabbed).toBe(false);
  });

  it('does nothing without the rider, or against a defeated target', async () => {
    const target = makeTarget();
    await applyGrabOnHit({}, {}, target, 'success', { grabOnHit: null }, { recordGrab: vi.fn() });
    await applyGrabOnHit({}, {}, { ...target, isDefeated: true }, 'success', plan, { recordGrab: vi.fn() });
    expect(target.actor.increaseCondition).not.toHaveBeenCalled();
  });
});

describe('applyChargeExtraDamage (#1038)', () => {
  function rollClass(log) {
    return class {
      constructor(formula) { this.formula = formula; this.total = 5; log.push(formula); }
      async evaluate() {}
      async alter(mult) { log.push(`x${mult}`); return { total: 10 }; }
    };
  }

  it('rolls the extra term with the stated type else the Strike type; doubles on a critical', async () => {
    const log = [];
    const target = makeTarget();
    expect(await applyChargeExtraDamage(target, { formula: '1d10', type: null }, 'success', 'piercing', { DamageRoll: rollClass(log) })).toBe('+5 extra damage');
    expect(log).toEqual(['(1d10)[piercing]']);
    expect(target.actor.applyDamage).toHaveBeenCalledTimes(1);
    log.length = 0;
    expect(await applyChargeExtraDamage(target, { formula: '1d10', type: 'fire' }, 'criticalSuccess', 'piercing', { DamageRoll: rollClass(log) })).toBe('+10 extra damage');
    expect(log).toEqual(['(1d10)[fire]', 'x2']);
  });

  // #1430: immune to critical hits -> a crit deals normal, not doubled, damage.
  it('does not double a critical hit against a creature immune to critical hits', async () => {
    const log = [];
    const target = makeTarget();
    target.actor.attributes = { immunities: [{ type: 'critical-hits' }] };
    expect(await applyChargeExtraDamage(target, { formula: '1d10', type: 'fire' }, 'criticalSuccess', 'piercing', { DamageRoll: rollClass(log) })).toBe('+5 extra damage');
    expect(log).toEqual(['(1d10)[fire]']);
  });

  it('still doubles a critical hit against a creature with other immunities', async () => {
    const log = [];
    const target = makeTarget();
    target.actor.attributes = { immunities: [{ type: 'fire' }] };
    await applyChargeExtraDamage(target, { formula: '1d10', type: 'fire' }, 'criticalSuccess', 'piercing', { DamageRoll: rollClass(log) });
    expect(log).toEqual(['(1d10)[fire]', 'x2']);
  });

  it('adds nothing on a miss or without an extra term', async () => {
    const target = makeTarget();
    const deps = { DamageRoll: rollClass([]) };
    expect(await applyChargeExtraDamage(target, { formula: '1d10' }, 'failure', 'piercing', deps)).toBeNull();
    expect(await applyChargeExtraDamage(target, null, 'success', 'piercing', deps)).toBeNull();
    expect(target.actor.applyDamage).not.toHaveBeenCalled();
  });
});

describe('releaseExpiredGrab (#1038)', () => {
  const deps = (record) => ({ grabRecordOf: () => record, releaseGrab: vi.fn().mockResolvedValue(true) });

  it('releases an expiring grab at a later turn of the grabber', async () => {
    const d = deps({ expiresOnGrabberTurn: true, round: 2 });
    expect(await releaseExpiredGrab({ round: 3 }, { id: 'n1' }, d)).toBe(true);
    expect(d.releaseGrab).toHaveBeenCalled();
  });

  it('keeps it within the round it was made, and keeps ordinary grabs', async () => {
    const same = deps({ expiresOnGrabberTurn: true, round: 3 });
    expect(await releaseExpiredGrab({ round: 3 }, { id: 'n1' }, same)).toBe(false);
    const plain = deps({ round: 1 });
    expect(await releaseExpiredGrab({ round: 5 }, { id: 'n1' }, plain)).toBe(false);
    expect(plain.releaseGrab).not.toHaveBeenCalled();
  });
});

describe('splitStrides (#1038)', () => {
  const cells = (n) => Array.from({ length: n }, (_v, i) => ({ gx: i + 1, gy: 0 }));

  it('splits a path into Strides of the per-Stride budget', () => {
    expect(splitStrides(cells(9), 3).map((s) => s.length)).toEqual([3, 3, 3]);
    expect(splitStrides(cells(7), 3).map((s) => s.length)).toEqual([3, 3, 1]);
  });

  it('counts a costlier square against the Stride it falls in', () => {
    const cost = (cell) => (cell.gx === 2 ? 2 : 1);
    expect(splitStrides(cells(5), 3, cost).map((s) => s.length)).toEqual([2, 3]);
  });

  it('an empty path has no Strides', () => {
    expect(splitStrides([], 3)).toEqual([]);
    expect(splitStrides(null, 3)).toEqual([]);
  });
});

describe('runStrideStrikes (#1038, Skittering Assault)', () => {
  // A corridor along y=0; opponents stand at fixed x; reach is 1 square.
  const cells = (from, to) => Array.from({ length: to - from + 1 }, (_v, i) => ({ gx: from + i, gy: 0 }));
  const foe = (id, x) => ({ id, x, isDefeated: false });
  function makeDeps({ outcomes = [], disrupted = null } = {}) {
    const state = { at: { gx: 0, gy: 0 }, walked: [], struck: [] };
    const queue = [...outcomes];
    return {
      state,
      deps: {
        canStrikeFrom: (cell, opponent) => (Math.abs(cell.gx - opponent.x) <= 1 ? { slug: 'leg' } : null),
        walk: vi.fn(async (_from, steps) => {
          state.walked.push(steps.map((c) => c.gx));
          state.at = steps.at(-1);
          const stop = disrupted != null && steps.some((c) => c.gx === disrupted);
          return { disrupted: stop, cell: stop ? { gx: disrupted, gy: 0 } : state.at };
        }),
        strike: vi.fn(async (opponent) => {
          state.struck.push(opponent.id);
          return queue.shift() ?? 'success';
        }),
        isDown: () => false,
      },
    };
  }
  const run = (segments, opponents, deps, endsOnCritFailure = true) =>
    runStrideStrikes({ segments, start: { gx: 0, gy: 0 }, opponents, endsOnCritFailure }, deps);

  it('makes at most one Strike per Stride, each at a different creature', async () => {
    const { deps, state } = makeDeps();
    // Two creatures both near the first Stride; one further on in Stride 3.
    const result = await run([cells(1, 3), cells(4, 6), cells(7, 9)], [foe('a', 2), foe('b', 3), foe('c', 8)], deps);
    expect(state.struck).toEqual(['a', 'b', 'c']);
    expect(result.attacks).toBe(3);
    expect(result.strikeRecords.map((r) => r.targetId)).toEqual(['a', 'b', 'c']);
  });

  it('never strikes the same creature twice, even when it stays in reach for several Strides', async () => {
    const { deps, state } = makeDeps();
    const result = await run([cells(1, 3), cells(4, 6), cells(7, 9)], [foe('a', 5)], deps);
    expect(state.struck).toEqual(['a']);
    expect(result.attacks).toBe(1);
  });

  it('skips a Stride with no creature in reach without aborting the rest of the walk', async () => {
    const { deps, state } = makeDeps();
    const result = await run([cells(1, 3), cells(4, 6), cells(7, 9)], [foe('far', 9)], deps);
    expect(state.walked.flat()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(result.attacks).toBe(1);
    expect(state.struck).toEqual(['far']);
  });

  it('strikes at the first point of the Stride where the creature is in reach, then walks on', async () => {
    const { deps, state } = makeDeps();
    await run([cells(1, 6)], [foe('a', 4)], deps);
    // reach 1 -> first in reach at x=3: walk 1..3, strike, then 4..6
    expect(state.walked).toEqual([[1, 2, 3], [4, 5, 6]]);
  });

  it('a critical failure ends the ability: no further Strikes or movement', async () => {
    const { deps, state } = makeDeps({ outcomes: ['criticalFailure'] });
    const result = await run([cells(1, 3), cells(4, 6), cells(7, 9)], [foe('a', 2), foe('b', 5), foe('c', 8)], deps);
    expect(state.struck).toEqual(['a']);
    expect(result.ended).toBe('critical failure');
    expect(state.walked.flat()).toEqual([1]); // walked to the Strike point (x=1), then stopped
  });

  it('a critical failure only ends it when the text says so', async () => {
    const { deps, state } = makeDeps({ outcomes: ['criticalFailure'] });
    await run([cells(1, 3), cells(4, 6)], [foe('a', 2), foe('b', 5)], deps, false);
    expect(state.struck).toEqual(['a', 'b']);
  });

  it('every Strike goes through the same strike() call (the MAP stays deferred, the caller counts it afterwards)', async () => {
    const { deps } = makeDeps();
    await run([cells(1, 3), cells(4, 6)], [foe('a', 2), foe('b', 5)], deps);
    expect(deps.strike.mock.calls.map((c) => c.length)).toEqual([2, 2]);
  });

  it('a disrupted move (a reaction) ends it without further Strikes', async () => {
    const { deps, state } = makeDeps({ disrupted: 2 });
    const result = await run([cells(1, 3), cells(4, 6)], [foe('a', 5)], deps);
    expect(result.moveStatus).toBe('disrupted');
    expect(state.struck).toEqual([]);
  });

  it('defeated creatures are never struck; no path means no Strikes', async () => {
    const { deps, state } = makeDeps();
    const dead = { ...foe('a', 2), isDefeated: true };
    expect((await run([cells(1, 3)], [dead], deps)).attacks).toBe(0);
    expect((await run([], [foe('b', 1)], deps)).attacks).toBe(0);
    expect(state.struck).toEqual([]);
  });

  it('stops when the mover goes down', async () => {
    const { deps, state } = makeDeps();
    let down = false;
    deps.strike = vi.fn(async (o) => { state.struck.push(o.id); down = true; return 'success'; });
    deps.isDown = () => down;
    const result = await run([cells(1, 3), cells(4, 6)], [foe('a', 2), foe('b', 5)], deps);
    expect(result.attacks).toBe(1);
  });
});

describe('applyPostHitSave (#1345)', () => {
  const rhino = { postHitSave: { save: 'reflex', dc: 21, maxSize: 'med', shoveFeet: 5, conditions: ['prone'] } };
  const daeodon = { postHitSave: { save: 'reflex', dc: 19, maxSize: 'med', shoveFeet: null, conditions: ['prone'] } };
  const target = { name: 'Rogue', actor: {}, token: {} };
  function mkDeps(degree, size = 'med') {
    const calls = [];
    return {
      calls,
      deps: {
        rollSave: vi.fn(async () => degree),
        shove: vi.fn(async (n) => { calls.push(['shove', n]); }),
        applyProne: vi.fn(async () => { calls.push(['prone']); return 'Prone'; }),
        targetSize: () => size,
      },
    };
  }

  it('is skipped on a miss and a critical miss', async () => {
    for (const outcome of ['failure', 'criticalFailure']) {
      const { deps } = mkDeps('failure');
      expect(await applyPostHitSave({}, {}, target, outcome, rhino, 5, deps)).toEqual({ note: null });
      expect(deps.rollSave).not.toHaveBeenCalled();
    }
  });

  it('is skipped above the size cap with a "too large" note', async () => {
    const { deps } = mkDeps('failure', 'lg');
    const { note } = await applyPostHitSave({}, {}, target, 'success', rhino, 5, deps);
    expect(note).toContain('too large');
    expect(deps.rollSave).not.toHaveBeenCalled();
  });

  it('also applies to a critical hit', async () => {
    const { deps, calls } = mkDeps('failure');
    await applyPostHitSave({}, {}, target, 'criticalSuccess', rhino, 5, deps);
    expect(calls).toEqual([['shove', 1], ['prone']]);
  });

  it('a failed save shoves (feet / grid distance squares) then applies Prone', async () => {
    const { deps, calls } = mkDeps('failure');
    const { note } = await applyPostHitSave({}, {}, target, 'success', rhino, 5, deps);
    expect(calls).toEqual([['shove', 1], ['prone']]);
    expect(note).toContain('Reflex DC 21');
    expect(note).toContain('shoved 5 ft');
    expect(deps.rollSave).toHaveBeenCalledWith({ save: 'reflex', dc: 21, traits: [], rollOptions: [] });
  });

  it('scales the shove to the grid distance', async () => {
    const { deps, calls } = mkDeps('failure');
    await applyPostHitSave({}, {}, target, 'success', rhino, 10, deps);
    expect(calls[0]).toEqual(['shove', 0.5]);
  });

  it('a critical failure has the same effect as a failure', async () => {
    const { deps, calls } = mkDeps('criticalFailure');
    await applyPostHitSave({}, {}, target, 'success', rhino, 5, deps);
    expect(calls).toEqual([['shove', 1], ['prone']]);
  });

  it('a success or critical success applies nothing', async () => {
    for (const degree of ['success', 'criticalSuccess']) {
      const { deps, calls } = mkDeps(degree);
      const { note } = await applyPostHitSave({}, {}, target, 'success', rhino, 5, deps);
      expect(calls).toEqual([]);
      expect(note).toContain('resisted');
    }
  });

  it('no shoveFeet means no shove (Daeodon)', async () => {
    const { deps, calls } = mkDeps('failure');
    await applyPostHitSave({}, {}, target, 'success', daeodon, 5, deps);
    expect(calls).toEqual([['prone']]);
    expect(deps.shove).not.toHaveBeenCalled();
  });

  it('a thrown shove still applies Prone and the note says the shove failed', async () => {
    const { deps, calls } = mkDeps('failure');
    deps.shove = vi.fn(async () => { throw new Error('blocked'); });
    const { note } = await applyPostHitSave({}, {}, target, 'success', rhino, 5, deps);
    expect(calls).toEqual([['prone']]);
    expect(note).toContain('shove failed');
  });

  it('does nothing without the rider, a token, or when the target is defeated', async () => {
    const { deps } = mkDeps('failure');
    expect(await applyPostHitSave({}, {}, target, 'success', {}, 5, deps)).toEqual({ note: null });
    expect(await applyPostHitSave({}, {}, { ...target, isDefeated: true }, 'success', rhino, 5, deps)).toEqual({ note: null });
    expect(await applyPostHitSave({}, {}, { name: 'x' }, 'success', rhino, 5, deps)).toEqual({ note: null });
    expect(deps.rollSave).not.toHaveBeenCalled();
  });

  it('a null save result (no roll made) applies nothing', async () => {
    const { deps, calls } = mkDeps(null);
    const { note } = await applyPostHitSave({}, {}, target, 'success', rhino, 5, deps);
    expect(calls).toEqual([]);
    expect(note).toBeNull();
  });
});

describe('applyStrikeDamageBonus (#1345)', () => {
  function rollClass(log) {
    return class {
      constructor(formula) { this.formula = formula; this.total = 4; log.push(formula); }
      async evaluate() {}
      async alter(mult, add) { log.push(`alter(${mult},${add})`); return { total: 8 }; }
    };
  }
  const makeT = () => ({ name: 'Rogue', actor: { applyDamage: vi.fn().mockResolvedValue(undefined) }, token: {} });

  it('applies the bonus on a hit in the Strike type', async () => {
    const log = [];
    const t = makeT();
    const note = await applyStrikeDamageBonus(t, { amount: 4, type: 'circumstance' }, 'success', 'slashing', { DamageRoll: rollClass(log) });
    expect(log).toEqual(['(4)[slashing]']);
    expect(t.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(note).toContain('+4');
  });

  it('doubles on a critical hit', async () => {
    const log = [];
    const t = makeT();
    const note = await applyStrikeDamageBonus(t, { amount: 4, type: 'circumstance' }, 'criticalSuccess', 'slashing', { DamageRoll: rollClass(log) });
    expect(log).toEqual(['(4)[slashing]', 'alter(2,0)']);
    expect(note).toContain('+8');
  });

  it('does nothing on a miss or without a bonus', async () => {
    const log = [];
    const t = makeT();
    expect(await applyStrikeDamageBonus(t, { amount: 4, type: 'circumstance' }, 'failure', 'slashing', { DamageRoll: rollClass(log) })).toBeNull();
    expect(await applyStrikeDamageBonus(t, null, 'success', 'slashing', { DamageRoll: rollClass(log) })).toBeNull();
    expect(log).toEqual([]);
    expect(t.actor.applyDamage).not.toHaveBeenCalled();
  });
});

describe('doubleOnCrit (#1430)', () => {
  const roll = () => ({ alter: vi.fn(async () => ({ doubled: true })) });
  it('doubles only a crit against a non-immune target', async () => {
    expect(await doubleOnCrit(roll(), 'criticalSuccess', { attributes: { immunities: [] } })).toEqual({ doubled: true });
    const r = roll();
    expect(await doubleOnCrit(r, 'success', {})).toBe(r);
    expect(await doubleOnCrit(r, 'criticalSuccess', { attributes: { immunities: [{ type: 'critical-hits' }] } })).toBe(r);
  });
});

describe('runStrideStrikeChain (#1388, Dance of Burning War)', () => {
  const foe = (id) => ({ id, name: id });
  /** Stubs: `outcomes` are consumed per Strike; `inReach` ids are Strikeable without a Stride. */
  function deps({ outcomes, targets = [], inReach = [], disruptAt = null, downAfter = null } = {}) {
    const calls = [];
    let strikes = 0;
    let strides = 0;
    const queue = [...targets];
    return {
      calls,
      canStrikeFrom: vi.fn((cell, opp) => (inReach.includes(opp.id) || cell === `at:${opp.id}` ? { slug: 'jaws' } : null)),
      nextTarget: vi.fn(() => queue.shift() ?? null),
      strideTo: vi.fn(async (opp) => {
        strides += 1;
        calls.push('stride');
        return { disrupted: disruptAt === strides, cell: `at:${opp.id}` };
      }),
      strike: vi.fn(async (opp) => {
        strikes += 1;
        calls.push(`strike:${opp.id}`);
        return outcomes[strikes - 1];
      }),
      isDown: vi.fn(() => downAfter !== null && strikes >= downAfter),
    };
  }
  const run = (d, first = foe('a'), max = 3) => runStrideStrikeChain({ firstTarget: first, maxStrikes: max, start: 'far' }, d);

  it('ends on a miss with no further Stride', async () => {
    const d = deps({ outcomes: ['failure'] });
    const r = await run(d);
    expect(r).toMatchObject({ attacks: 1, strikeOutcomes: ['failure'], ended: 'miss', moveStatus: 'moved', hits: [] });
    expect(d.strideTo).toHaveBeenCalledTimes(1);
  });

  it('stops at three Strikes when all hit', async () => {
    const d = deps({ outcomes: ['success', 'criticalSuccess', 'success', 'success'], targets: [foe('b'), foe('c'), foe('d')] });
    const r = await run(d);
    expect(r.attacks).toBe(3);
    expect(r.ended).toBe('three Strikes');
    expect(r.hits.map((h) => h.id)).toEqual(['a', 'b', 'c']);
    expect(r.strikeRecords[1]).toEqual({ slug: 'jaws', targetId: 'b', outcome: 'criticalSuccess' });
  });

  it('a disrupted Stride ends it with no Strike that round', async () => {
    const d = deps({ outcomes: [], disruptAt: 1 });
    const r = await run(d);
    expect(r).toMatchObject({ attacks: 0, moveStatus: 'disrupted', ended: 'move disrupted' });
    expect(d.strike).not.toHaveBeenCalled();
  });

  it('hitting the same creature twice lists it once but counts both attacks', async () => {
    const d = deps({ outcomes: ['success', 'success', 'failure'], targets: [foe('a'), foe('a')] });
    const r = await run(d);
    expect(r.attacks).toBe(3);
    expect(r.hits.map((h) => h.id)).toEqual(['a']);
  });

  it('chooses each follow-up target via nextTarget and ends with hits so far when none remain', async () => {
    const d = deps({ outcomes: ['success', 'success'], targets: [foe('b')] });
    const r = await run(d);
    expect(r.ended).toBe('no target');
    expect(r.hits.map((h) => h.id)).toEqual(['a', 'b']);
    expect(d.nextTarget).toHaveBeenCalledTimes(2);
  });

  it('skips the Stride when already in reach', async () => {
    const d = deps({ outcomes: ['failure'], inReach: ['a'] });
    await run(d);
    expect(d.strideTo).not.toHaveBeenCalled();
  });

  it('ends out of reach when the Stride does not get the Strike in reach', async () => {
    const d = deps({ outcomes: [] });
    d.canStrikeFrom.mockReturnValue(null);
    const r = await run(d);
    expect(r).toMatchObject({ attacks: 0, ended: 'out of reach' });
  });

  it('stops before the next round when the mover is down', async () => {
    const d = deps({ outcomes: ['success', 'success'], targets: [foe('b')], downAfter: 1 });
    const r = await run(d);
    expect(r.attacks).toBe(1);
    expect(d.nextTarget).not.toHaveBeenCalled();
  });

  it('issues Strides and Strikes strictly in order', async () => {
    const d = deps({ outcomes: ['success', 'success', 'failure'], targets: [foe('b'), foe('c')] });
    await run(d);
    expect(d.calls).toEqual(['stride', 'strike:a', 'stride', 'strike:b', 'stride', 'strike:c']);
  });
});
