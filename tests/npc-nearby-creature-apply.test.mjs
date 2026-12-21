import { readFileSync } from 'node:fs';
import { describe, it, expect, vi } from 'vitest';
import { applyNearbyCreature } from '../scripts/npc-nearby-creature-apply.mjs';
import { validateNearbyTable } from '../scripts/npc-nearby-creature.mjs';

// #1687 Task 4: the pure application of a reviewed nearby-creature entry, with every Foundry step injected.
const TABLE = validateNearbyTable(JSON.parse(readFileSync(new URL('../data/npc-nearby-creature-abilities.json', import.meta.url), 'utf8'))).entries;
const entryOf = (name) => TABLE.find((e) => e.name === name && !/junth/i.test(e.key));

function make({ saveOutcome = 'failure', healed = 7, effectOk = true, toggleEnded = true } = {}) {
  const calls = [];
  const deps = {
    heal: vi.fn(async (formula) => { calls.push(['heal', formula]); return { performed: true, healed }; }),
    rollSave: vi.fn(async (_t, d) => { calls.push(['save', d]); return saveOutcome; }),
    rollDamage: vi.fn(async (formula, type) => { calls.push(['roll', formula, type]); return { total: 11, formula }; }),
    applyBasicSave: vi.fn(async (roll, outcome) => { calls.push(['basic', outcome]); }),
    raiseCondition: vi.fn(async (_a, slug, value) => { calls.push(['cond', slug, value]); return { applied: true }; }),
    createEffect: vi.fn(async (uuid) => { calls.push(['effect', uuid]); return effectOk; }),
    grantTempHp: vi.fn(async (_a, n) => { calls.push(['temp', n]); }),
    endToggle: vi.fn(async (name) => { calls.push(['endToggle', name]); return toggleEnded; }),
  };
  const combatant = { id: 'c1', name: 'npc', actor: { id: 'a1' } };
  const target = { id: 't1', name: 'foe', actor: { id: 'a2' } };
  const item = { name: 'X', system: { traits: { value: [] } } };
  return { deps, calls, ctx: (entry, hit = { id: 't1', matchedBy: null }) => ({ combatant, item, entry, hit, target }) };
}

describe('Feed on Despair', () => {
  for (const [outcome] of [['criticalSuccess'], ['success'], ['failure'], ['criticalFailure']]) {
    it(`heals 2d8 then rolls 3d8 void against a basic Fortitude DC 25 save (${outcome})`, async () => {
      const m = make({ saveOutcome: outcome });
      const r = await applyNearbyCreature(m.ctx(entryOf('Feed on Despair')), m.deps);
      expect(r).toMatchObject({ performed: true, healed: 7, tone: 'success', target: { id: 't1' } });
      expect(r.gmNote).toMatch(/Gone Dark/);
      expect(m.deps.heal).toHaveBeenCalledWith('2d8');
      expect(m.calls.find((c) => c[0] === 'save')[1]).toMatchObject({ save: 'fortitude', dc: 25 });
      expect(m.calls.find((c) => c[0] === 'roll')).toEqual(['roll', '3d8', 'void']);
      expect(m.deps.applyBasicSave).toHaveBeenCalledWith({ total: 11, formula: '3d8' }, outcome, expect.objectContaining({ id: 't1' }));
    });
  }
  it('spends nothing when the save cannot be rolled', async () => {
    const m = make({ saveOutcome: null });
    expect(await applyNearbyCreature(m.ctx(entryOf('Feed on Despair')), m.deps)).toEqual({ performed: false });
    expect(m.deps.heal).not.toHaveBeenCalled();
  });
});

describe('Consume Essence', () => {
  const trait = { id: 't1', matchedBy: 'trait' };
  it('failure -> Drained 1, critical failure -> Drained 2', async () => {
    let m = make({ saveOutcome: 'failure' });
    await applyNearbyCreature(m.ctx(entryOf('Consume Essence'), trait), m.deps);
    expect(m.deps.heal).toHaveBeenCalledWith('5d6');
    expect(m.calls.find((c) => c[0] === 'save')[1]).toMatchObject({ save: 'fortitude', dc: 29 });
    expect(m.calls.find((c) => c[0] === 'cond')).toEqual(['cond', 'drained', 1]);
    m = make({ saveOutcome: 'criticalFailure' });
    await applyNearbyCreature(m.ctx(entryOf('Consume Essence'), trait), m.deps);
    expect(m.calls.find((c) => c[0] === 'cond')).toEqual(['cond', 'drained', 2]);
  });
  it('success and critical success leave the creature alone but still heal', async () => {
    for (const saveOutcome of ['success', 'criticalSuccess']) {
      const m = make({ saveOutcome });
      const r = await applyNearbyCreature(m.ctx(entryOf('Consume Essence'), trait), m.deps);
      expect(r.performed).toBe(true);
      expect(m.deps.raiseCondition).not.toHaveBeenCalled();
    }
  });
  it('a name-only match rolls no save and applies no condition', async () => {
    const m = make();
    const r = await applyNearbyCreature(m.ctx(entryOf('Consume Essence'), { id: 't1', matchedBy: 'name' }), m.deps);
    expect(r.performed).toBe(true);
    expect(m.deps.rollSave).not.toHaveBeenCalled();
    expect(m.deps.raiseCondition).not.toHaveBeenCalled();
    expect(m.deps.heal).toHaveBeenCalledWith('5d6');
  });
});

describe('effects, temp HP and flat heals', () => {
  it('Drink Emotions heals 1d4 and creates its effect once, with no temp HP', async () => {
    const m = make();
    const r = await applyNearbyCreature(m.ctx(entryOf('Drink Emotions'), { id: 't1', matchedBy: null }), m.deps);
    expect(r).toMatchObject({ performed: true });
    expect(r.target).toBeUndefined();
    expect(m.deps.heal).toHaveBeenCalledWith('1d4');
    expect(m.deps.createEffect).toHaveBeenCalledTimes(1);
    expect(m.deps.createEffect).toHaveBeenCalledWith('Compendium.pf2e.bestiary-effects.Item.wL4QI1h4YvdHoOuG');
    expect(m.deps.grantTempHp).not.toHaveBeenCalled();
  });
  it('Blood in the Water creates the effect once and does not also write temp HP (the effect carries it)', async () => {
    const m = make();
    const r = await applyNearbyCreature(m.ctx(entryOf('Blood in the Water')), m.deps);
    expect(r.performed).toBe(true);
    expect(m.deps.heal).not.toHaveBeenCalled();
    expect(m.deps.createEffect).toHaveBeenCalledTimes(1);
    expect(m.deps.grantTempHp).not.toHaveBeenCalled();
  });
  it('Blood in the Water falls back to granting the temp HP when the effect cannot be created', async () => {
    const m = make({ effectOk: false });
    const r = await applyNearbyCreature(m.ctx(entryOf('Blood in the Water')), m.deps);
    expect(r.performed).toBe(true);
    expect(m.deps.grantTempHp).toHaveBeenCalledWith(expect.anything(), 9);
    expect(r.gmNote).toMatch(/effect/);
  });
  it('an entry with tempHp and no tempHpFromEffect grants it directly', async () => {
    const m = make();
    const entry = { ...entryOf('Blood in the Water'), tempHpFromEffect: false, effectUuid: undefined };
    const r = await applyNearbyCreature(m.ctx(entry), m.deps);
    expect(r.performed).toBe(true);
    expect(m.deps.grantTempHp).toHaveBeenCalledWith(expect.anything(), 9);
    expect(m.deps.createEffect).not.toHaveBeenCalled();
  });
  it('Turkek heals 7', async () => {
    const m = make();
    const r = await applyNearbyCreature(m.ctx(TABLE.find((e) => e.key.includes('turkek'))), m.deps);
    expect(r.performed).toBe(true);
    expect(m.deps.heal).toHaveBeenCalledWith('7');
  });
  it('a heal that cannot be applied spends nothing', async () => {
    const m = make();
    m.deps.heal.mockResolvedValue({ performed: false });
    expect(await applyNearbyCreature(m.ctx(entryOf('Drink Emotions')), m.deps)).toEqual({ performed: false });
    expect(m.deps.createEffect).not.toHaveBeenCalled();
  });
});

// #2033: Feed on Sorrow heals 10 per qualifying enemy, to a maximum of 40.
describe('Feed on Sorrow', () => {
  const sorrow = entryOf('Feed on Sorrow');
  it('heals 10 for one, 40 for four and for five (the cap), passing the number string to heal', async () => {
    for (const [count, formula] of [[1, '10'], [2, '20'], [4, '40'], [5, '40'], [9, '40']]) {
      const m = make({ healed: Number(formula) });
      const r = await applyNearbyCreature({ ...m.ctx(sorrow), count }, m.deps);
      expect(m.deps.heal, String(count)).toHaveBeenCalledWith(formula);
      expect(r, String(count)).toMatchObject({ performed: true, healed: Number(formula), tone: 'success' });
      expect(r.target).toBeUndefined();
    }
  });
  it('a count of 0 (or none) heals nothing and spends nothing', async () => {
    for (const count of [0, undefined]) {
      const m = make();
      expect(await applyNearbyCreature({ ...m.ctx(sorrow), count }, m.deps)).toEqual({ performed: false });
      expect(m.deps.heal).not.toHaveBeenCalled();
    }
  });
  it('spends nothing when the heal itself does nothing', async () => {
    const m = make();
    m.deps.heal.mockResolvedValue({ performed: false });
    expect(await applyNearbyCreature({ ...m.ctx(sorrow), count: 3 }, m.deps)).toEqual({ performed: false });
  });
});

// #3234: endToggle is an entry field beside rider (not a rider kind): after the heal and the damage it turns the
// named prose toggle off through deps.endToggle, once, and a save that cannot be rolled spends nothing.
describe('endToggle (#3234)', () => {
  const withToggle = { ...entryOf('Feed on Despair'), endToggle: { ability: 'Go Dark' } };
  it('saves first, then heals, then damages, then ends the toggle exactly once', async () => {
    const m = make({ saveOutcome: 'failure' });
    const r = await applyNearbyCreature(m.ctx(withToggle), m.deps);
    expect(m.calls.map((c) => c[0])).toEqual(['save', 'heal', 'roll', 'basic', 'endToggle']);
    expect(m.deps.endToggle).toHaveBeenCalledTimes(1);
    expect(m.deps.endToggle).toHaveBeenCalledWith('Go Dark');
    expect(r.performed).toBe(true);
    expect(r.text).toMatch(/glow reactivates/);
  });
  it('a save that cannot be rolled spends nothing and never ends the toggle', async () => {
    const m = make({ saveOutcome: null });
    expect(await applyNearbyCreature(m.ctx(withToggle), m.deps)).toEqual({ performed: false });
    expect(m.deps.endToggle).not.toHaveBeenCalled();
  });
  it('a heal that is refused spends nothing and never ends the toggle', async () => {
    const m = make();
    m.deps.heal.mockResolvedValue({ performed: false });
    expect(await applyNearbyCreature(m.ctx(withToggle), m.deps)).toEqual({ performed: false });
    expect(m.deps.endToggle).not.toHaveBeenCalled();
  });
  it('no "glow reactivates" note when the toggle was already off', async () => {
    const m = make({ toggleEnded: false });
    const r = await applyNearbyCreature(m.ctx(withToggle), m.deps);
    expect(r.performed).toBe(true);
    expect(r.text).not.toMatch(/glow/);
    expect(r.gmNote ?? '').not.toMatch(/Go Dark/);
  });
  it('a throwing endToggle keeps the heal and the damage and adds a GM note naming the toggle', async () => {
    const m = make();
    m.deps.endToggle.mockRejectedValue(new Error('boom'));
    const r = await applyNearbyCreature(m.ctx(withToggle), m.deps);
    expect(r.performed).toBe(true);
    expect(m.deps.applyBasicSave).toHaveBeenCalled();
    expect(r.gmNote).toMatch(/Go Dark/);
  });
  it('an entry without endToggle never calls the dep', async () => {
    const m = make();
    await applyNearbyCreature(m.ctx(entryOf('Feed on Despair')), m.deps);
    expect(m.deps.endToggle).not.toHaveBeenCalled();
  });
});
