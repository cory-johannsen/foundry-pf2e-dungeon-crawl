// tests/npc-move-trailing.test.mjs
import { describe, it, expect, vi } from 'vitest';
import { applyGrabOnHit, applyChargeExtraDamage, releaseExpiredGrab } from '../scripts/npc-move-trailing.mjs';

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
