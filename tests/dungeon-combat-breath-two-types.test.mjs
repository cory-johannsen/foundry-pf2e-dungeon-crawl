import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  applyAgentDecision, getPendingAgentTurn, castBreathWeaponAndApplyDamage,
} from '../scripts/dungeon-combat.mjs';
import { installGlobals, makeCombatant, makeCombat } from './helpers/feat-execution-fixture.mjs';

// #2096: a two-type breath (the Magma Dragons' Pyroclastic Breath) through the REAL candidate path
// (getPendingAgentTurn -> parseBreathWeaponEffect -> the readyBreathWeapons push -> buildBreathWeaponCandidates)
// and the REAL executor dispatch (applyAgentDecision -> castBreathWeaponAndApplyDamage).
// The items are the verbatim pf2e 8.7.2 pack items (tests/fixtures/pyroclastic-breath-real.json).
const REAL = JSON.parse(readFileSync(new URL('./fixtures/pyroclastic-breath-real.json', import.meta.url), 'utf8')).items;
const realItem = (actor, id = 'b1') => ({
  ...structuredClone(REAL.find((r) => r.actor === actor).item), id, slug: null,
  toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }),
});

/**
 * A DamageRoll fake with the LIVE shape, checked read-only against the live world (a real DamageRoll built from
 * "(10d6)[fire],(5d12)[bludgeoning]"): `instances` is an Array with one entry per comma-joined term carrying `type`
 * and `total`; `alter(0.5, 0)` halves and `alter(2, 0)` doubles each instance (rounded down); a `+`-joined formula
 * collapses to one `untyped` instance. Every die rolls its maximum so totals are exact.
 */
class DamageRoll {
  constructor(formula, instances = null) {
    this.formula = formula;
    this.instances = instances ?? formula.split(/,(?![^(]*\))/).map((part) => {
      const m = /^\((\d+)d(\d+)\)\[(\w+)\]$/.exec(part.trim());
      return m ? { type: m[3], total: Number(m[1]) * Number(m[2]) } : { type: 'untyped', total: 0 };
    });
  }
  get total() { return this.instances.reduce((s, i) => s + i.total, 0); }
  async evaluate() { return this; }
  async alter(mult) { return new DamageRoll(this.formula, this.instances.map((i) => ({ ...i, total: Math.floor(i.total * mult) }))); }
}

function foeWith(id, gx, outcome) {
  const foe = makeCombatant({ id, gx, gy: 1, disposition: 1 });
  foe.actor.saves = { reflex: { roll: vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } } }); }) } };
  foe.actor.applyDamage = vi.fn(async () => {});
  return foe;
}

function scene(breathActor, outcome = 'failure') {
  const items = [realItem(breathActor)];
  const mover = makeCombatant({ id: 'npc', gx: 0, gy: 1, disposition: -1, action: items });
  mover.actor.items = items;
  mover.actor.items.get = (id) => items.find((i) => i.id === id);
  const foe = foeWith('foe', 2, outcome);
  const combat = makeCombat(mover, [foe], { picks: [], actionsRemaining: 3 });
  combat.turns = [mover, foe];
  combat.scene.createEmbeddedDocuments = vi.fn(async (_t, data) => data.map((_d, i) => ({ id: `tpl${i}` })));
  combat.scene.deleteEmbeddedDocuments = vi.fn(async () => {});
  globalThis.game.scenes = { viewed: { id: 's' } };
  globalThis.game.settings = { get: () => 0 };
  globalThis.canvas = { templates: { get: () => ({ shape: { contains: () => true } }) } };
  return { mover, foe, combat };
}

beforeEach(() => {
  installGlobals();
  globalThis.CONFIG.Dice.rolls = [DamageRoll];
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 2; return this; } async toMessage() {} };
});

const breathCandidate = async (combat) => (await getPendingAgentTurn(combat)).candidates.find((c) => c.id.startsWith('breathWeapon:'));

describe('a Magma Dragon is offered Pyroclastic Breath with both damage types', () => {
  it.each([
    ['Magma Dragon (Young)', [['5d6', 'fire'], ['3d12', 'bludgeoning']]],
    ['Magma Dragon (Adult)', [['7d6', 'fire'], ['4d12', 'bludgeoning']]],
    ['Magma Dragon (Ancient)', [['10d6', 'fire'], ['5d12', 'bludgeoning']]],
    ['Magma Archdragon', [['11d6', 'fire'], ['6d12', 'bludgeoning']]],
  ])('%s: the breathWeapon candidate carries the damage list', async (actor, terms) => {
    const { combat } = scene(actor);
    const candidate = await breathCandidate(combat);
    expect(candidate, 'the breath must be a candidate').toBeTruthy();
    expect(candidate).toMatchObject({ type: 'breathWeapon', save: 'reflex', rechargeFormula: '1d4', cost: 2 });
    expect(candidate.damage).toEqual(terms.map(([formula, type]) => ({ formula, type })));
    expect(candidate.damageFormula).toBe(terms[0][0]);
    expect(candidate.damageType).toBe('fire');
  });
});

describe('executing the offered breath rolls one damage roll with one instance per type', () => {
  const run = async (outcome) => {
    const w = scene('Magma Dragon (Adult)', outcome);
    const candidate = await breathCandidate(w.combat);
    await applyAgentDecision(w.combat, 'npc', candidate.id, 'r');
    return w.foe.actor.applyDamage.mock.calls.map((c) => c[0]);
  };
  const breakdown = (call) => call.damage.instances.map((i) => [i.type, i.total]);

  it('a failure applies the full roll: the comma-joined multi-instance formula, fire and bludgeoning', async () => {
    const calls = await run('failure');
    expect(calls).toHaveLength(1);
    expect(calls[0].damage.formula).toBe('(7d6)[fire],(4d12)[bludgeoning]');
    expect(breakdown(calls[0])).toEqual([['fire', 42], ['bludgeoning', 48]]);
    expect(calls[0].outcome).toBe('failure');
  });
  it('a success halves each type', async () => {
    const calls = await run('success');
    expect(breakdown(calls[0])).toEqual([['fire', 21], ['bludgeoning', 24]]);
  });
  it('a critical failure doubles each type', async () => {
    const calls = await run('criticalFailure');
    expect(breakdown(calls[0])).toEqual([['fire', 84], ['bludgeoning', 96]]);
  });
  it('a critical success deals nothing', async () => {
    expect(await run('criticalSuccess')).toEqual([]);
  });
});

describe('a breath rolls its damage once for the whole cone (#4485)', () => {
  it('two foes failing the save: one DamageRoll, both applied from it by their own degree', async () => {
    const made = [];
    const Base = globalThis.CONFIG.Dice.rolls[0];
    globalThis.CONFIG.Dice.rolls = [class DamageRoll extends Base { constructor(...a) { super(...a); made.push(a[0]); } }];
    const w = scene('Magma Dragon (Adult)', 'failure');
    const second = foeWith('foe2', 3, 'criticalFailure');
    w.combat.turns.push(second);
    await castBreathWeaponAndApplyDamage(w.combat, w.mover, [w.foe, second], 'b1', '7d6', 'fire', 'reflex', 30, null, { centerType: 'self' });
    expect(made).toHaveLength(1);
    expect(w.foe.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(second.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(w.foe.actor.applyDamage.mock.calls[0][0].damage.total).toBe(42);
    expect(second.actor.applyDamage.mock.calls[0][0].damage.total).toBe(84);
  });
});

describe('a one-type breath is unchanged', () => {
  it('the Tor Linnorm (first blast only; the smoke rider is #2418) rolls exactly (20d6)[fire]', async () => {
    const w = scene('Tor Linnorm');
    const candidate = await breathCandidate(w.combat);
    expect(candidate.damage).toEqual([{ formula: '20d6', type: 'fire' }]);
    await applyAgentDecision(w.combat, 'npc', candidate.id, 'r');
    expect(w.foe.actor.applyDamage.mock.calls.map((c) => c[0].damage.formula)).toEqual(['(20d6)[fire]']);
  });
});

describe('the executor with other term shapes', () => {
  const direct = async (damage) => {
    const w = scene('Magma Dragon (Adult)');
    await castBreathWeaponAndApplyDamage(w.combat, w.mover, [w.foe], 'b1', damage[0].formula, damage[0].type, 'reflex', 30, null, { centerType: 'self' }, damage);
    return w.foe.actor.applyDamage.mock.calls.map((c) => c[0].damage);
  };
  it('two terms of the same type stay two instances and do not throw', async () => {
    const [roll] = await direct([{ formula: '2d6', type: 'fire' }, { formula: '1d6', type: 'fire' }]);
    expect(roll.formula).toBe('(2d6)[fire],(1d6)[fire]');
    expect(roll.instances.map((i) => i.type)).toEqual(['fire', 'fire']);
  });
  it('three terms roll three instances', async () => {
    const [roll] = await direct([{ formula: '1d6', type: 'fire' }, { formula: '1d6', type: 'cold' }, { formula: '1d6', type: 'acid' }]);
    expect(roll.instances.map((i) => i.type)).toEqual(['fire', 'cold', 'acid']);
  });
  it('a call with no damage list (the old signature) rolls the single formula and type', async () => {
    const w = scene('Magma Dragon (Adult)');
    await castBreathWeaponAndApplyDamage(w.combat, w.mover, [w.foe], 'b1', '4d6', 'fire', 'reflex', 30, null, { centerType: 'self' });
    expect(w.foe.actor.applyDamage.mock.calls[0][0].damage.formula).toBe('(4d6)[fire]');
  });
});
