// #4263: swallow damage (the first swallow and each turn end of the swallowed creature) offers the swallowed creature's damage reactions,
// driven through the REAL executors (executeNpcSelfCandidate, runSaveOutcomeTurnEnd) with the reaction core spied.
import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('../scripts/save-outcome-effects.mjs', async (orig) => ({
  ...(await orig()),
  createRemainingAir: vi.fn(async () => ({ created: true, rounds: 5 })),
}));

import { executeNpcSelfCandidate, runSaveOutcomeTurnEnd, applyDamageWithProtection } from '../scripts/dungeon-combat.mjs';
import { setSwallowTable } from '../scripts/npc-swallow.mjs';
import { recordGrab } from '../scripts/dungeon-strike-riders.mjs';
import { setDamageReactionsCore } from '../scripts/damage-reactions.mjs';
import { installGlobals, makeCombatant, makeCombat } from './helpers/feat-execution-fixture.mjs';

const MODULE = 'pf2e-dungeon-crawl';
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const slice = load('tests/fixtures/npc-swallow-whole-slice.json').entries;
const table = load('data/npc-swallow-whole.json').entries;
const ENTRY = table.find((e) => e.size === 'huge' && e.damage === '(2d10+6)[bludgeoning]' && e.rupture === 20);
const REAL = slice.find((s) => s.descriptionHash === ENTRY.descriptionHash).item;

let spy;
beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === 'movementStepDelayMs' ? 0 : undefined) };
  globalThis.game.users = { activeGM: { isSelf: true } };
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; this.total = 17; }
    async evaluate() { return this; }
    async toMessage() {}
  };
  globalThis.CONFIG.Dice.rolls = [globalThis.Roll];
  Object.defineProperty(globalThis.Roll, 'name', { value: 'DamageRoll' });
  setSwallowTable([ENTRY]);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  spy = { resolveAllyProtection: vi.fn(async () => ({ resistance: 0, after: vi.fn() })), applyDamageWithProtection: vi.fn(async () => 'applied') };
  setDamageReactionsCore(spy);
});
afterEach(() => { setDamageReactionsCore(null); vi.restoreAllMocks(); });

function withConditions(actor) {
  actor.conditions = [];
  actor.increaseCondition = vi.fn(async (slug, opts) => { actor.conditions.push({ slug, value: opts?.value ?? 1 }); });
  actor.decreaseCondition = vi.fn(async (slug) => { actor.conditions = actor.conditions.filter((c) => c.slug !== slug); });
}

async function firstSwallow() {
  const item = { ...structuredClone(REAL), id: 'sw1', name: 'Swallow Whole', slug: 'swallow-whole', uuid: 'Actor.npc.Item.sw1', toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}) };
  const npc = makeCombatant({ id: 'npc', gx: 1, gy: 1, disposition: -1 });
  npc.token.elevation = 0;
  npc.actor.items = [item];
  npc.actor.itemTypes.action = [item];
  npc.actor.itemTypes.melee = [];
  npc.actor.getRollData = () => ({});
  npc.actor.skills.athletics = { dc: { value: 27 }, roll: vi.fn(async () => ({ degreeOfSuccess: 2, total: 30 })) };
  withConditions(npc.actor);
  const pc = makeCombatant({ id: 'pc', gx: 2, gy: 1, disposition: 1, type: 'character' });
  pc.token.elevation = 5;
  pc.actor.system.traits.size.value = 'lg';
  pc.actor.saves = { reflex: { dc: { value: 20 } } };
  withConditions(pc.actor);
  pc.actor.itemTypes.effect = [];
  pc.actor.conditions.push({ slug: 'grabbed', value: 1 });
  const combat = makeCombat(npc, [pc], { picks: [] });
  combat.turns = [npc, pc];
  combat.scene.tokens = [npc.token, pc.token];
  await recordGrab(combat, npc, pc, { limb: 'jaws' });
  return { npc, pc, combat };
}

function mk(id, gx, gy, disposition, type = 'npc') {
  const c = makeCombatant({ id, gx, gy, disposition, type });
  c.actor.conditions = [];
  c.token.elevation = 0;
  c.actor.itemTypes.effect = [];
  c.actor.increaseCondition = vi.fn(); c.actor.decreaseCondition = vi.fn();
  return c;
}
async function swallowedBoard({ swallowerId = 'npc' } = {}) {
  const npc = mk('npc', 3, 1, -1);
  const pc = mk('pc', 3, 1, 1, 'character');
  const combat = makeCombat(npc, [pc], { picks: [], width: 20 });
  combat.turns = [npc, pc];
  combat.combatants = Object.assign([npc, pc], { get: (id) => [npc, pc].find((c) => c.id === id) });
  for (const c of combat.combatants) { c.parent = combat; c.combat = combat; }
  combat.unsetFlag = vi.fn(async () => {});
  await combat.setFlag(MODULE, 'swallows', { pc: { swallowerId, damage: '(2d10+6)[bludgeoning]', rupture: 20, size: 'huge', targetSize: 'med', escapeDc: 27, restoreElevation: 5, effectIds: [], appliedConditions: [] } });
  return { npc, pc, combat };
}

describe('first swallow damage offers reactions (#4263)', () => {
  it('the swallower is the attacker and the swallowed creature the target; the damage goes through the protection step, not around it', async () => {
    const { npc, pc, combat } = await firstSwallow();
    const result = await executeNpcSelfCandidate(combat, npc, { type: 'npcSelf', family: 'swallowWhole', itemId: 'sw1', targetId: 'pc' });
    expect(result.performed).toBe(true);
    expect(spy.resolveAllyProtection).toHaveBeenCalledTimes(1);
    const [c, attacker, target, opts] = spy.resolveAllyProtection.mock.calls[0];
    expect([c, attacker, target]).toEqual([combat, npc, pc]);
    expect(opts).toMatchObject({ allowNpc: true, allowPlayers: true, incomingDamage: 17 });
    expect(spy.applyDamageWithProtection).toHaveBeenCalledWith(pc.actor, expect.objectContaining({ token: pc.token, damage: expect.objectContaining({ formula: expect.stringContaining('2d10+6') }) }), expect.anything());
    expect(pc.actor.applyDamage).not.toHaveBeenCalled();
    expect(result.damaged).toBe(17);
  });
  it('a failing reaction step still applies the damage once', async () => {
    spy.resolveAllyProtection.mockRejectedValue(new Error('boom'));
    const { npc, pc, combat } = await firstSwallow();
    await executeNpcSelfCandidate(combat, npc, { type: 'npcSelf', family: 'swallowWhole', itemId: 'sw1', targetId: 'pc' });
    expect(pc.actor.applyDamage).toHaveBeenCalledTimes(1);
  });
});

describe('turn-end swallow damage offers reactions (#4263)', () => {
  it('the swallower named by the record is the attacker', async () => {
    const { npc, pc, combat } = await swallowedBoard();
    await runSaveOutcomeTurnEnd(pc);
    expect(spy.resolveAllyProtection).toHaveBeenCalledTimes(1);
    const [c, attacker, target] = spy.resolveAllyProtection.mock.calls[0];
    expect([c, attacker, target]).toEqual([combat, npc, pc]);
    expect(spy.applyDamageWithProtection).toHaveBeenCalledTimes(1);
    expect(pc.actor.applyDamage).not.toHaveBeenCalled();
  });
  it('a swallower no longer in the combat: plain damage exactly once (never lost, no reaction asked)', async () => {
    const { pc, combat } = await swallowedBoard({ swallowerId: 'gone' });
    await runSaveOutcomeTurnEnd(pc);
    expect(spy.resolveAllyProtection).not.toHaveBeenCalled();
    expect(pc.actor.applyDamage).toHaveBeenCalledTimes(1);
  });
  it('a failing reaction step still applies the damage once', async () => {
    spy.applyDamageWithProtection.mockRejectedValue(new Error('boom'));
    const { pc } = await swallowedBoard();
    await runSaveOutcomeTurnEnd(pc);
    expect(pc.actor.applyDamage).toHaveBeenCalledTimes(1);
  });
  it('a negated hit (the real protection step with negate) applies no damage', async () => {
    spy.resolveAllyProtection.mockResolvedValue({ negate: true });
    spy.applyDamageWithProtection = vi.fn(applyDamageWithProtection);
    const { pc } = await swallowedBoard();
    await runSaveOutcomeTurnEnd(pc);
    expect(spy.applyDamageWithProtection).toHaveBeenCalledTimes(1);
    expect(pc.actor.applyDamage).not.toHaveBeenCalled();
  });
  it('the reactor `after` step runs once, after the damage', async () => {
    const order = [];
    const after = vi.fn(() => order.push('after'));
    spy.resolveAllyProtection.mockResolvedValue({ resistance: 0, after });
    spy.applyDamageWithProtection = vi.fn(applyDamageWithProtection);
    const { pc } = await swallowedBoard();
    pc.actor.applyDamage = vi.fn(async () => { order.push('damage'); });
    await runSaveOutcomeTurnEnd(pc);
    expect(order).toEqual(['damage', 'after']);
  });
});
