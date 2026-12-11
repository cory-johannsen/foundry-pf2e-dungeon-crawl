// tests/npc-drain-apply.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi } from 'vitest';
import { applyDrain, describeDrainOffer } from '../scripts/npc-drain-apply.mjs';
import { validateDrainTable, drainEntryFor } from '../scripts/npc-drain.mjs';

// #1684 Task 3: the pure executor, with injected deps, against real entries of the shipped table.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const SLICE = load('tests/fixtures/npc-drain-slice.json').entries;
const TABLE = validateDrainTable(load('data/npc-drain-abilities.json')).entries;
const entryOf = (actor, name = 'Drink Blood') => {
  const f = SLICE.find((e) => e.actor === actor && e.name === name);
  return drainEntryFor(f.item, TABLE);
};

function make({ entry, hp = 10, max = 30, temp = 0, victim = {}, degree = 'success', applyResult = true } = {}) {
  const user = { id: 'u', name: 'Vamp', actor: { system: { attributes: { hp: { value: hp, max, temp } } } } };
  const target = { id: 't', name: 'Victim', actor: { type: victim.type ?? 'character' } };
  const held = { drained: 0, stupefied: 0, ...(victim.values ?? {}) };
  const deps = {
    rollCheck: vi.fn(async () => (degree === null ? null : { degree })),
    conditionValue: vi.fn((_a, slug) => held[slug] ?? 0),
    applyCondition: vi.fn(async () => applyResult),
    kill: vi.fn(async () => {}),
    rollDamage: vi.fn(async () => ({ total: 5 })),
    applyDamage: vi.fn(async () => {}),
    heal: vi.fn(async (n) => ({ performed: true, healed: n })),
    grantTempHp: vi.fn(async () => {}),
  };
  const ctx = { combatant: user, item: { name: 'Drink Blood' }, entry, target, grabbed: victim.grabbed ?? false, dc: 25 };
  return { ctx, deps };
}

describe('applyDrain checks (#1684)', () => {
  it('a Grabbed victim: the Athletics check is rolled against the DC; a failure applies nothing and the action is spent', async () => {
    for (const degree of ['failure', 'criticalFailure']) {
      const { ctx, deps } = make({ entry: entryOf('Raudltz Arudora'), degree, victim: { grabbed: true } });
      const out = await applyDrain(ctx, deps);
      expect(deps.rollCheck).toHaveBeenCalledWith(25);
      expect(out).toMatchObject({ performed: true, tone: 'failure' });
      expect(deps.applyCondition).not.toHaveBeenCalled();
      expect(deps.heal).not.toHaveBeenCalled();
      expect(deps.grantTempHp).not.toHaveBeenCalled();
    }
  });
  it('a check that cannot be rolled spends nothing', async () => {
    const { ctx, deps } = make({ entry: entryOf('Raudltz Arudora'), degree: null, victim: { grabbed: true } });
    expect(await applyDrain(ctx, deps)).toEqual({ performed: false });
  });
  it('a non-Grabbed victim of the standard text is automatic (no check)', async () => {
    const { ctx, deps } = make({ entry: entryOf('Raudltz Arudora') });
    const out = await applyDrain(ctx, deps);
    expect(deps.rollCheck).not.toHaveBeenCalled();
    expect(out.performed).toBe(true);
  });
  it('the always-check texts roll even for a non-Grabbed victim; the Asanbosam rolls only when not Grabbed', async () => {
    let m = make({ entry: entryOf('The Dancing Lady') });
    await applyDrain(m.ctx, m.deps);
    expect(m.deps.rollCheck).toHaveBeenCalledTimes(1);
    m = make({ entry: entryOf('Asanbosam'), victim: { grabbed: true } });
    await applyDrain(m.ctx, m.deps);
    expect(m.deps.rollCheck).not.toHaveBeenCalled();
    m = make({ entry: entryOf('Asanbosam') });
    await applyDrain(m.ctx, m.deps);
    expect(m.deps.rollCheck).toHaveBeenCalledTimes(1);
  });
});

describe('applyDrain first drain (#1684)', () => {
  it('applies the starting value, then heals the fixed amount', async () => {
    const { ctx, deps } = make({ entry: entryOf('Raudltz Arudora'), hp: 10, max: 40 });
    const out = await applyDrain(ctx, deps);
    expect(deps.applyCondition).toHaveBeenCalledWith(ctx.target, 'drained', 2);
    expect(deps.heal).toHaveBeenCalledWith(16);
    expect(deps.grantTempHp).not.toHaveBeenCalled();
    expect(out).toMatchObject({ performed: true, tone: 'success', healed: 16 });
  });
  it('the excess over max HP is temporary HP, and a user at full HP gets all of it as temporary HP', async () => {
    let m = make({ entry: entryOf('Raudltz Arudora'), hp: 30, max: 40 });
    await applyDrain(m.ctx, m.deps);
    expect(m.deps.heal).toHaveBeenCalledWith(10);
    expect(m.deps.grantTempHp).toHaveBeenCalledWith(m.ctx.combatant.actor, 6);
    m = make({ entry: entryOf('Raudltz Arudora'), hp: 40, max: 40 });
    await applyDrain(m.ctx, m.deps);
    expect(m.deps.heal).not.toHaveBeenCalled();
    expect(m.deps.grantTempHp).toHaveBeenCalledWith(m.ctx.combatant.actor, 16);
  });
  it('a larger existing temporary HP is not lowered (the deps are asked for the larger total, never less)', async () => {
    const { ctx, deps } = make({ entry: entryOf('Raudltz Arudora'), hp: 40, max: 40, temp: 20 });
    await applyDrain(ctx, deps);
    expect(deps.grantTempHp).not.toHaveBeenCalled();
  });
  it('percentMax floors (Ezio Gaeta at 45 max HP heals 4)', async () => {
    const { ctx, deps } = make({ entry: entryOf('Ezio Gaeta'), hp: 10, max: 45 });
    // the entry reads the user's max HP
    ctx.combatant.actor.system.attributes.hp.max = 45;
    await applyDrain(ctx, deps);
    expect(deps.heal).toHaveBeenCalledWith(4);
  });
  it('an unreadable max HP skips the heal with a GM note', async () => {
    const { ctx, deps } = make({ entry: entryOf('Ezio Gaeta') });
    ctx.combatant.actor.system.attributes.hp.max = undefined;
    const out = await applyDrain(ctx, deps);
    expect(deps.heal).not.toHaveBeenCalled();
    expect(out.performed).toBe(true);
    expect(out.gmNote).toMatch(/maximum HP/i);
  });
  it('Drink Essence applies Drained and Stupefied at the text values', async () => {
    const { ctx, deps } = make({ entry: entryOf('Okoa', 'Drink Essence') });
    await applyDrain(ctx, deps);
    expect(deps.applyCondition).toHaveBeenCalledWith(ctx.target, 'drained', 1);
    expect(deps.applyCondition).toHaveBeenCalledWith(ctx.target, 'stupefied', 1);
  });
  it('a condition that fails to apply, or is negated, leaves the heal off and says so', async () => {
    for (const applyResult of [false, 'negated']) {
      const { ctx, deps } = make({ entry: entryOf('Raudltz Arudora'), applyResult });
      const out = await applyDrain(ctx, deps);
      expect(deps.heal).not.toHaveBeenCalled();
      expect(deps.grantTempHp).not.toHaveBeenCalled();
      expect(out.performed).toBe(true);
      expect(out.gmNote ?? out.text).toMatch(/drained/i);
    }
  });
  it('a throwing condition application is a GM line, never an unhandled error', async () => {
    const { ctx, deps } = make({ entry: entryOf('Raudltz Arudora') });
    deps.applyCondition.mockRejectedValue(new Error('boom'));
    const out = await applyDrain(ctx, deps);
    expect(out.performed).toBe(true);
    expect(out.gmNote).toMatch(/drained/i);
    expect(deps.heal).not.toHaveBeenCalled();
  });
});

describe('applyDrain repeat and kill (#1684)', () => {
  it('a repeat raises Drained by 1 and heals nothing', async () => {
    const { ctx, deps } = make({ entry: entryOf('Raudltz Arudora'), victim: { values: { drained: 2 } } });
    const out = await applyDrain(ctx, deps);
    expect(deps.applyCondition).toHaveBeenCalledWith(ctx.target, 'drained', 3);
    expect(deps.heal).not.toHaveBeenCalled();
    expect(deps.grantTempHp).not.toHaveBeenCalled();
    expect(out.performed).toBe(true);
  });
  it('Drink Essence raises the lower value, Drained on a tie', async () => {
    let m = make({ entry: entryOf('Okoa', 'Drink Essence'), victim: { values: { drained: 2, stupefied: 1 } } });
    await applyDrain(m.ctx, m.deps);
    expect(m.deps.applyCondition).toHaveBeenCalledTimes(1);
    expect(m.deps.applyCondition).toHaveBeenCalledWith(m.ctx.target, 'stupefied', 2);
    m = make({ entry: entryOf('Okoa', 'Drink Essence'), victim: { values: { drained: 1, stupefied: 1 } } });
    await applyDrain(m.ctx, m.deps);
    expect(m.deps.applyCondition).toHaveBeenCalledWith(m.ctx.target, 'drained', 2);
  });
  it('reaching the killAt value kills the victim and heals nothing', async () => {
    const { ctx, deps } = make({ entry: entryOf('Raudltz Arudora'), victim: { values: { drained: 4 } } });
    const out = await applyDrain(ctx, deps);
    expect(deps.kill).toHaveBeenCalledWith(ctx.target);
    expect(deps.heal).not.toHaveBeenCalled();
    expect(out).toMatchObject({ performed: true, died: true });
  });
  it('a text with no kill clause never kills (Drained 5 and 6 just rise)', async () => {
    const { ctx, deps } = make({ entry: entryOf('Vampire Guardian'), victim: { values: { drained: 4 } } });
    await applyDrain(ctx, deps);
    expect(deps.kill).not.toHaveBeenCalled();
    expect(deps.applyCondition).toHaveBeenCalledWith(ctx.target, 'drained', 5);
  });
  it('the Asanbosam stops at Drained 3: nothing changes, no heal, no kill', async () => {
    const { ctx, deps } = make({ entry: entryOf('Asanbosam'), victim: { values: { drained: 3 }, grabbed: true }, applyResult: false });
    const out = await applyDrain(ctx, deps);
    expect(deps.kill).not.toHaveBeenCalled();
    expect(deps.heal).not.toHaveBeenCalled();
    expect(out.performed).toBe(true);
  });
});

describe('applyDrain Slurp Blood (#1684)', () => {
  it('damages the victim then heals the user, even when the damage kills the victim', async () => {
    const order = [];
    const { ctx, deps } = make({ entry: entryOf('Puddles Ghoul', 'Slurp Blood'), hp: 10, max: 30 });
    deps.rollDamage.mockImplementation(async (formula, type) => { order.push(`roll ${formula} ${type}`); return { total: 5 }; });
    deps.applyDamage.mockImplementation(async () => { order.push('damage'); ctx.target.isDefeated = true; });
    deps.heal.mockImplementation(async (n) => { order.push(`heal ${n}`); return { performed: true, healed: n }; });
    const out = await applyDrain(ctx, deps);
    expect(order).toEqual(['roll 1d6+1 piercing', 'damage', 'heal 3']);
    expect(deps.applyCondition).not.toHaveBeenCalled();
    expect(out).toMatchObject({ performed: true, healed: 3 });
  });
  it('the heal excess becomes temporary HP at full HP', async () => {
    const { ctx, deps } = make({ entry: entryOf('Tough Puddles Ghoul', 'Slurp Blood'), hp: 30, max: 30 });
    await applyDrain(ctx, deps);
    expect(deps.heal).not.toHaveBeenCalled();
    expect(deps.grantTempHp).toHaveBeenCalledWith(ctx.combatant.actor, 4);
  });
});

describe('describeDrainOffer (#1684)', () => {
  it('names the victim, the condition and the heal', () => {
    const s = describeDrainOffer(entryOf('Raudltz Arudora'), 'Valeros', { grabbed: true });
    expect(s).toMatch(/Valeros/);
    expect(s).toMatch(/Drained 2/);
    expect(s).toMatch(/16/);
    expect(describeDrainOffer(entryOf('Ezio Gaeta'), 'V', {})).toMatch(/10%/);
    expect(describeDrainOffer(entryOf('Puddles Ghoul', 'Slurp Blood'), 'V', {})).toMatch(/1d6\+1 piercing/);
  });
});
