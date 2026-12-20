// tests/npc-move-trailing.test.mjs
import { describe, it, expect, vi } from 'vitest';
import { applyGrabOnHit, applyChargeExtraDamage, releaseExpiredGrab, splitStrides, runStrideStrikes, runMoveStrikes, runStrideStrikeChain, applyPostHitSave, applyStrikeDamageBonus, doubleOnCrit, bonusDamageApplies, applyMoveBonusDamage, requireAllNamedStrikes } from '../scripts/npc-move-trailing.mjs';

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
    expect(record).toHaveBeenCalledWith(combat, mover, target, { expiresOnGrabberTurn: true, escapeDc: 20, condition: 'grabbed' });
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
  const rhino = { postHitSave: { save: 'reflex', dc: 21, maxSize: 'med', shoveFeet: 5, conditions: [{ slug: 'prone' }], when: 'hit' } };
  const daeodon = { postHitSave: { save: 'reflex', dc: 19, maxSize: 'med', shoveFeet: null, conditions: [{ slug: 'prone' }], when: 'hit' } };
  const target = { name: 'Rogue', actor: {}, token: {} };
  function mkDeps(degree, size = 'med', damaged = 5) {
    const calls = [];
    return {
      calls,
      deps: {
        rollSave: vi.fn(async () => degree),
        shove: vi.fn(async (n) => { calls.push(['shove', n]); }),
        applyConditions: vi.fn(async (list) => { for (const c of list) calls.push([c.slug]); return list.map((c) => c.slug).join(', '); }),
        damagedBy: vi.fn(() => damaged),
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

// #1408: "Strides/Flies/Climbs and makes up to N Strikes at any point during
// the movement, each against a different target" -- the whole route is one
// movement, not one Strike per Stride.
describe('runMoveStrikes (#1408)', () => {
  const near = (a, b) => Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gy - b.gy)) <= 1;
  const route = (n) => Array.from({ length: n }, (_, i) => ({ gx: i + 1, gy: 0 }));
  const foe = (id, gx, extra = {}) => ({ id, gx, gy: 0, isDefeated: false, ...extra });

  function harness({ opponents, outcomes = {}, disruptAt = null, downAfter = null }) {
    const log = { walks: [], strikes: [] };
    let walks = 0;
    const deps = {
      canStrikeFrom: (cell, opponent) => (near(cell, opponent) ? { slug: 'claw' } : null),
      walk: async (from, steps) => {
        walks += 1;
        log.walks.push(steps.map((c) => c.gx));
        const disrupted = disruptAt === walks;
        return { disrupted, cell: disrupted ? steps[0] : steps.at(-1) };
      },
      strike: async (opponent, action, made) => {
        log.strikes.push({ id: opponent.id, made, slug: action.slug });
        return outcomes[opponent.id] ?? 'success';
      },
      isDown: () => downAfter !== null && log.strikes.length >= downAfter,
    };
    return { deps, log, opponents };
  }
  const run = (h, { steps = route(8), maxStrikes = 4, endsOnCritFailure = false } = {}) =>
    runMoveStrikes({ steps, start: { gx: 0, gy: 0 }, opponents: h.opponents, maxStrikes, endsOnCritFailure }, h.deps);

  it('allowRepeat: with no different-target rule one creature may take every Strike (#1958)', async () => {
    const h = harness({ opponents: [foe('a', 2)] });
    const result = await runMoveStrikes({ steps: route(8), start: { gx: 0, gy: 0 }, opponents: h.opponents, maxStrikes: 2, allowRepeat: true }, h.deps);
    expect(h.log.strikes.map((s) => s.id)).toEqual(['a', 'a']);
    expect(h.log.strikes.map((s) => s.made)).toEqual([0, 1]);
    expect(result.attacks).toBe(2);
    expect(h.log.walks.flat().at(-1)).toBe(8);
  });

  it('without allowRepeat the same creature is still struck once', async () => {
    const h = harness({ opponents: [foe('a', 2)] });
    const result = await run(h, { maxStrikes: 2 });
    expect(result.attacks).toBe(1);
  });

  it('caps the Strikes at maxStrikes along the one route and still walks the rest of it', async () => {
    const h = harness({ opponents: [foe('a', 2), foe('b', 4), foe('c', 6), foe('d', 8)] });
    const result = await run(h, { maxStrikes: 2 });
    expect(h.log.strikes.map((s) => s.id)).toEqual(['a', 'b']);
    expect(result.attacks).toBe(2);
    expect(result.moveStatus).toBe('moved');
    expect(h.log.walks.flat().at(-1)).toBe(8);
    expect(h.log.walks.flat()).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('strikes a creature in reach at two consecutive points once only', async () => {
    const h = harness({ opponents: [foe('a', 4)] });
    const result = await run(h);
    expect(h.log.strikes).toHaveLength(1);
    expect(result.strikeRecords).toEqual([{ slug: 'claw', targetId: 'a', outcome: 'success' }]);
  });

  it('strikes several different creatures from one point, in preference order, until maxStrikes', async () => {
    const h = harness({ opponents: [{ ...foe('x', 3), gy: 1 }, { ...foe('y', 3), gy: -1 }, foe('z', 3)] });
    const result = await run(h, { maxStrikes: 3 });
    expect(h.log.strikes.map((s) => s.id)).toEqual(['x', 'y', 'z']);
    expect(h.log.strikes.map((s) => s.made)).toEqual([0, 1, 2]);
    expect(result.attacks).toBe(3);
  });

  it('exactly N reachable targets makes N Strikes; N+1 still makes N; N-1 makes N-1; none makes the move alone', async () => {
    const make = (n) => harness({ opponents: Array.from({ length: n }, (_, i) => foe(`t${i}`, 2 + i)) });
    for (const [reachable, expected] of [[2, 2], [3, 2], [1, 1], [0, 0]]) {
      const h = make(reachable);
      const result = await run(h, { maxStrikes: 2 });
      expect(result.attacks).toBe(expected);
      expect(h.log.walks.flat().at(-1)).toBe(8);
    }
  });

  it('strikes from the starting cell before walking, passing the Strikes already made', async () => {
    const h = harness({ opponents: [foe('a', 1), foe('b', 1)] });
    await run(h, { maxStrikes: 2 });
    expect(h.log.strikes.map((s) => [s.id, s.made])).toEqual([['a', 0], ['b', 1]]);
    expect(h.log.walks[0][0]).toBe(1); // the first walk is after the Strikes
    expect(h.log.walks.flat()).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('skips a defeated creature and a creature out of reach everywhere along the route', async () => {
    const h = harness({ opponents: [foe('dead', 2, { isDefeated: true }), foe('far', 20), foe('a', 3)] });
    const result = await run(h);
    expect(h.log.strikes.map((s) => s.id)).toEqual(['a']);
    expect(result.attacks).toBe(1);
  });

  it('stops walking and striking after a disruption', async () => {
    const h = harness({ opponents: [foe('a', 2), foe('b', 6)], disruptAt: 2 });
    const result = await run(h);
    expect(result.moveStatus).toBe('disrupted');
    expect(result.ended).toBe('move disrupted');
    expect(h.log.strikes.map((s) => s.id)).toEqual(['a']);
    expect(h.log.walks).toHaveLength(2);
  });

  it('a critical failure ends the movement only when endsOnCritFailure', async () => {
    const continues = harness({ opponents: [foe('a', 2), foe('b', 5)], outcomes: { a: 'criticalFailure' } });
    const kept = await run(continues);
    expect(continues.log.strikes.map((s) => s.id)).toEqual(['a', 'b']);
    expect(kept.ended).toBeNull();
    expect(continues.log.walks.flat().at(-1)).toBe(8);

    const ends = harness({ opponents: [foe('a', 2), foe('b', 5)], outcomes: { a: 'criticalFailure' } });
    const stopped = await run(ends, { endsOnCritFailure: true });
    expect(ends.log.strikes.map((s) => s.id)).toEqual(['a']);
    expect(stopped.ended).toBe('critical failure');
    expect(ends.log.walks.flat().at(-1)).toBeLessThan(8);
  });

  it('stops everything once the mover is down', async () => {
    const h = harness({ opponents: [foe('a', 2), foe('b', 5)], downAfter: 1 });
    const result = await run(h);
    expect(result.attacks).toBe(1);
    expect(h.log.walks.flat().at(-1)).toBeLessThan(8);
  });

  it('an empty route still strikes what is in reach of the starting cell', async () => {
    const h = harness({ opponents: [foe('a', 1)] });
    const result = await run(h, { steps: [] });
    expect(result.attacks).toBe(1);
    expect(h.log.walks).toEqual([]);
  });
});

describe("releaseExpiredGrab with several entries (#1865)", () => {
  it("releases only the expired entries, each by target", async () => {
    const entries = [
      { targetId: "a", expiresOnGrabberTurn: true, round: 1 },
      { targetId: "b", round: 1 },
      { targetId: "c", expiresOnGrabberTurn: true, round: 3 },
    ];
    const releaseGrab = vi.fn(async () => true);
    const done = await releaseExpiredGrab({ round: 3 }, { id: "g" }, { grabRecordOf: () => entries[0], releaseGrab, grabEntriesOf: () => entries });
    expect(done).toBe(true);
    expect(releaseGrab.mock.calls.map((c) => c[2])).toEqual([{ targetId: "a" }]);
  });
});

// #1898: a movement Strike's `bonusDamage` rider (Flying Leap's 2d6 precision when above the target, Rocketing
// Strafe's 2d6). Gate (plan Task 2 step 1): applyChargeExtraDamage already takes a `precision` term in its formula
// -- the real compendium writes it `(2d6[precision])[untyped]` -- and doubles it on a critical hit, so it is unchanged.
describe('bonusDamageApplies (#1898)', () => {
  const leap = { dice: '2d6', precision: true, whenAbove: true };
  const strafe = { dice: '2d6', precision: false, whenAbove: false };
  it('an unconditional bonus always applies', () => {
    expect(bonusDamageApplies(strafe, { moverElevation: 0, targetElevation: 0 })).toEqual({ apply: true, note: null });
    expect(bonusDamageApplies(strafe, {})).toEqual({ apply: true, note: null });
  });
  it('whenAbove applies only with the mover strictly above the target', () => {
    expect(bonusDamageApplies(leap, { moverElevation: 10, targetElevation: 0 })).toEqual({ apply: true, note: null });
    expect(bonusDamageApplies(leap, { moverElevation: 10, targetElevation: 5 }).apply).toBe(true);
  });
  it.each([
    ['equal', { moverElevation: 10, targetElevation: 10 }],
    ['below', { moverElevation: 0, targetElevation: 10 }],
    ['unknown mover', { targetElevation: 0 }],
    ['unknown target', { moverElevation: 10 }],
    ['not a number', { moverElevation: '10', targetElevation: NaN }],
  ])('whenAbove does not apply when %s, and says what to add by hand', (_label, elevations) => {
    const r = bonusDamageApplies(leap, { ...elevations, moverName: 'Disciple', targetName: 'Rogue' });
    expect(r.apply).toBe(false);
    expect(r.note).toBe('Disciple is not above Rogue by token elevation; add 2d6 precision damage by hand if it is');
  });
});

describe('applyMoveBonusDamage (#1898)', () => {
  const rollClass = (log) => class {
    constructor(formula) { this.formula = formula; this.total = 7; log.push(formula); }
    async evaluate() {}
    async alter(mult) { log.push(`x${mult}`); return { total: 14 }; }
  };
  const mk = (elevation) => ({ name: 'Rogue', actor: { applyDamage: vi.fn().mockResolvedValue(undefined) }, token: { elevation }, isDefeated: false });
  const mover = (elevation) => ({ name: 'Disciple', token: { elevation } });
  const leap = { dice: '2d6', precision: true, whenAbove: true };
  const strafe = { dice: '2d6', precision: false, whenAbove: false };

  it('Flying Leap above the target rolls 2d6 precision in the Strike type, doubled on a critical', async () => {
    const log = [];
    const target = mk(0);
    expect(await applyMoveBonusDamage(leap, { target, mover: mover(10), outcome: 'success', fallbackType: 'slashing' }, { DamageRoll: rollClass(log) })).toEqual({ note: '+7 bonus damage', gmNote: null });
    expect(log).toEqual(['(2d6[precision])[slashing]']);
    log.length = 0;
    await applyMoveBonusDamage(leap, { target, mover: mover(10), outcome: 'criticalSuccess', fallbackType: 'slashing' }, { DamageRoll: rollClass(log) });
    expect(log).toEqual(['(2d6[precision])[slashing]', 'x2']);
  });
  it('Flying Leap not above the target adds no damage and notes it (on a hit only)', async () => {
    const target = mk(10);
    const r = await applyMoveBonusDamage(leap, { target, mover: mover(10), outcome: 'success', fallbackType: 'slashing' }, { DamageRoll: rollClass([]) });
    expect(r.note).toBeNull();
    expect(r.gmNote).toContain('not above Rogue');
    expect(target.actor.applyDamage).not.toHaveBeenCalled();
    const miss = await applyMoveBonusDamage(leap, { target, mover: mover(10), outcome: 'failure', fallbackType: 'slashing' }, { DamageRoll: rollClass([]) });
    expect(miss).toEqual({ note: null, gmNote: null });
  });
  it('Rocketing Strafe rolls plain 2d6 in the Strike type on a hit and nothing on a miss', async () => {
    const log = [];
    const target = mk(0);
    expect((await applyMoveBonusDamage(strafe, { target, mover: mover(10), outcome: 'success', fallbackType: 'bludgeoning' }, { DamageRoll: rollClass(log) })).note).toBe('+7 bonus damage');
    expect(log).toEqual(['(2d6)[bludgeoning]']);
    for (const outcome of ['failure', 'criticalFailure', null]) {
      expect(await applyMoveBonusDamage(strafe, { target, mover: mover(10), outcome, fallbackType: 'bludgeoning' }, { DamageRoll: rollClass([]) })).toEqual({ note: null, gmNote: null });
    }
    expect(target.actor.applyDamage).toHaveBeenCalledTimes(1);
  });
  it('no bonus means nothing', async () => {
    expect(await applyMoveBonusDamage(null, { target: mk(0), mover: mover(10), outcome: 'success' }, {})).toEqual({ note: null, gmNote: null });
  });
});

// #1898: Darting Flurry's named Strikes pick the action for each Strike by its position.
describe('runMoveStrikes with named Strikes (#1898)', () => {
  const opp = (id) => ({ id, isDefeated: false });
  it('passes the number of Strikes already made to canStrikeFrom, so each Strike can use its own action', async () => {
    const asked = [];
    const run = await runMoveStrikes(
      { steps: [{ gx: 1, gy: 0 }, { gx: 2, gy: 0 }], start: { gx: 0, gy: 0 }, opponents: [opp('a'), opp('b')], maxStrikes: 2 },
      {
        canStrikeFrom: (_cell, opponent, made) => { asked.push([opponent.id, made]); return { slug: made === 0 ? 'blade' : 'card' }; },
        walk: async (_from, steps) => ({ disrupted: false, cell: steps.at(-1) }),
        strike: async (_opponent, _action, made) => (made === 0 ? 'success' : 'failure'),
        isDown: () => false,
      },
    );
    expect(run.strikeRecords.map((r) => [r.slug, r.targetId])).toEqual([['blade', 'a'], ['card', 'b']]);
    expect(asked.some(([, made]) => made === 1)).toBe(true);
  });
});

// #3056: a repeat-target plan (Darting Flurry, Aerial Attack) Strikes a creature not struck yet first, wherever along
// the route it is, and only then a creature already struck: the one creature in reach takes every Strike.
describe('runMoveStrikes with allowRepeat (#3056)', () => {
  const opp = (id) => ({ id, isDefeated: false });
  const cells = [{ gx: 0, gy: 0 }, { gx: 1, gy: 0 }, { gx: 2, gy: 0 }];
  const go = (reach, opponents, allowRepeat) => runMoveStrikes(
    { steps: cells.slice(1), start: cells[0], opponents, maxStrikes: 2, allowRepeat },
    {
      canStrikeFrom: (cell, opponent) => (reach[opponent.id].includes(cell.gx) ? { slug: 's' } : null),
      walk: async (_from, steps) => ({ disrupted: false, cell: steps.at(-1) }),
      strike: async () => 'success',
      isDown: () => false,
    },
  );
  it('one creature in reach: both Strikes at it with allowRepeat, one without', async () => {
    expect((await go({ a: [0, 1, 2] }, [opp('a')], true)).strikeRecords.map((r) => r.targetId)).toEqual(['a', 'a']);
    expect((await go({ a: [0, 1, 2] }, [opp('a')], false)).strikeRecords.map((r) => r.targetId)).toEqual(['a']);
  });
  it('a second creature reachable later on the route is struck instead of a repeat', async () => {
    expect((await go({ a: [0, 1, 2], b: [2] }, [opp('a'), opp('b')], true)).strikeRecords.map((r) => r.targetId)).toEqual(['a', 'b']);
  });
  it('two creatures in reach together: one Strike each', async () => {
    expect((await go({ a: [0], b: [0] }, [opp('a'), opp('b')], true)).strikeRecords.map((r) => r.targetId)).toEqual(['a', 'b']);
  });
  it('the repeat Strike waits for a point where the struck creature is in reach', async () => {
    expect((await go({ a: [1] }, [opp('a')], true)).strikeRecords.map((r) => r.targetId)).toEqual(['a', 'a']);
  });
});

describe('requireAllNamedStrikes (#1898)', () => {
  const blade = { slug: 'blade' };
  const card = { slug: 'card' };
  it('a plan with named Strikes needs every one of them ready, in order; anything else passes through', () => {
    expect(requireAllNamedStrikes({ strikes: ['blade', 'card'] }, [blade, card])).toEqual([blade, card]);
    expect(requireAllNamedStrikes({ strikes: ['blade', 'card'] }, [blade])).toEqual([]);
    expect(requireAllNamedStrikes({ strikes: ['blade', 'card'] }, [])).toEqual([]);
    expect(requireAllNamedStrikes({ limb: 'fist' }, [blade])).toEqual([blade]);
    expect(requireAllNamedStrikes(null, [blade])).toEqual([blade]);
  });
});

describe('applyPostHitSave: conditions and the "damaged" gate (#2379)', () => {
  const target = { name: 'Rogue', actor: {}, token: {} };
  const thunder = { postHitSave: { save: 'fortitude', dc: 18, maxSize: 'med', shoveFeet: null, conditions: [{ slug: 'stunned', value: 1 }], when: 'damaged' } };
  const ram = { postHitSave: { save: 'fortitude', dc: 16, maxSize: 'lg', shoveFeet: null, conditions: [{ slug: 'slowed', value: 1, durationSeconds: 6 }], when: 'hit' } };
  const mk = (degree, { size = 'med', damaged = 5 } = {}) => ({
    rollSave: vi.fn(async () => degree),
    shove: vi.fn(async () => {}),
    applyConditions: vi.fn(async (list) => list.map((c) => (c.value ? `${c.slug} ${c.value}` : c.slug)).join(', ')),
    damagedBy: vi.fn(() => damaged),
    targetSize: () => size,
  });
  it('Thundering Charge: a hit that dealt damage and a failed save applies Stunned 1', async () => {
    const deps = mk('failure');
    const { note } = await applyPostHitSave({}, {}, target, 'success', thunder, 5, deps);
    expect(deps.applyConditions).toHaveBeenCalledWith([{ slug: 'stunned', value: 1 }]);
    expect(note).toContain('Fortitude DC 18');
    expect(note).toContain('stunned 1');
    expect(deps.rollSave).toHaveBeenCalledWith({ save: 'fortitude', dc: 18, traits: [], rollOptions: [] });
  });
  it('Thundering Charge: a hit that dealt no damage makes no save', async () => {
    const deps = mk('failure', { damaged: 0 });
    const { note } = await applyPostHitSave({}, {}, target, 'success', thunder, 5, deps);
    expect(deps.rollSave).not.toHaveBeenCalled();
    expect(deps.applyConditions).not.toHaveBeenCalled();
    expect(note).toMatch(/no damage/);
  });
  it('Ramming Speed: a hit that dealt no damage still saves (the text says "hit")', async () => {
    const deps = mk('criticalFailure', { damaged: 0 });
    await applyPostHitSave({}, {}, target, 'success', ram, 5, deps);
    expect(deps.rollSave).toHaveBeenCalledTimes(1);
    expect(deps.applyConditions).toHaveBeenCalledWith([{ slug: 'slowed', value: 1, durationSeconds: 6 }]);
  });
  it('Ramming Speed: Huge targets get no save, Large ones do; a success applies nothing', async () => {
    const huge = mk('failure', { size: 'huge' });
    expect((await applyPostHitSave({}, {}, target, 'success', ram, 5, huge)).note).toContain('too large');
    expect(huge.rollSave).not.toHaveBeenCalled();
    const lg = mk('success', { size: 'lg' });
    const { note } = await applyPostHitSave({}, {}, target, 'success', ram, 5, lg);
    expect(lg.rollSave).toHaveBeenCalledTimes(1);
    expect(lg.applyConditions).not.toHaveBeenCalled();
    expect(note).toContain('resisted');
  });
  it('a throwing applyConditions is reported in the note, not thrown', async () => {
    const deps = mk('failure');
    deps.applyConditions = vi.fn(async () => { throw new Error('boom'); });
    const { note } = await applyPostHitSave({}, {}, target, 'success', thunder, 5, deps);
    expect(note).toMatch(/could not be applied/);
  });
});

