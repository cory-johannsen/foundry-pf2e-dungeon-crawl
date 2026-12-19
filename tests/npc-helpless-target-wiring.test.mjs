// tests/npc-helpless-target-wiring.test.mjs
import { describe, it, expect } from 'vitest';
import { npcSelfRequirementHolds } from '../scripts/combat-leaves-3.mjs';

// #2944 wiring: the REAL npcSelfRequirementHolds answers { type: 'helplessTargetInReach' } against a
// live-shaped combat (conditions an iterable of { slug }, tokens with disposition, grid on the scene).
const cond = (slug) => ({ slug, system: {} });
const creature = (conditions = [], extra = {}) => ({
  type: 'character', conditions, flags: {}, itemTypes: { effect: [] }, items: [],
  system: { attributes: { hp: { value: 10, max: 10 }, reach: { value: 5 } }, traits: { value: [] } }, ...extra,
});
const mk = (id, square, actor, { enemy = true, width = 1, defeated = false } = {}) => ({
  id, actor, name: id, isDefeated: defeated,
  token: { id: `tok-${id}`, x: square * 100, y: 0, width, height: width, disposition: enemy ? 1 : -1 },
});
function world(others) {
  const me = { id: 'me', actor: { ...creature(), type: 'npc' }, name: 'me', isDefeated: false, token: { id: 'tok-me', x: 0, y: 0, width: 1, height: 1, disposition: -1 } };
  return { combat: { round: 1, scene: { grid: { size: 100, distance: 5 } }, combatants: [me, ...others], getFlag: () => undefined }, me };
}
const holds = (combat, id = 'me') => npcSelfRequirementHolds({ type: 'helplessTargetInReach' }, combat?.combatants?.[0]?.actor, [], { combat, combatantId: id });

describe('Requirements gate: helplessTargetInReach (#2944)', () => {
  it('is true with a Grabbed opponent in reach', () => {
    expect(holds(world([mk('g', 1, creature([cond('grabbed')]))]).combat)).toBe(true);
  });
  it.each(['paralyzed', 'restrained', 'unconscious'])('is true for a %s opponent in reach', (slug) => {
    expect(holds(world([mk('g', 1, creature([cond(slug)]))]).combat)).toBe(true);
  });
  it('is true for a Set-shaped condition collection too', () => {
    expect(holds(world([mk('g', 1, creature(new Set([cond('grabbed')])))]).combat)).toBe(true);
  });
  it('is false for an unconscious ALLY, a prone enemy, an out-of-reach Grabbed enemy, a defeated or actor-less one', () => {
    expect(holds(world([mk('a', 1, creature([cond('unconscious')]), { enemy: false })]).combat)).toBe(false);
    expect(holds(world([mk('p', 1, creature([cond('prone')]))]).combat)).toBe(false);
    expect(holds(world([mk('far', 3, creature([cond('grabbed')]))]).combat)).toBe(false);
    expect(holds(world([mk('d', 1, creature([cond('grabbed')]), { defeated: true })]).combat)).toBe(false);
    expect(holds(world([mk('n', 1, null)]).combat)).toBe(false);
  });
  it('a Large creature at exactly reach (edge to edge 5 ft) counts, one square further does not', () => {
    expect(holds(world([mk('big', 1, creature([cond('grabbed')]), { width: 2 })]).combat)).toBe(true);
    expect(holds(world([mk('big', 2, creature([cond('grabbed')]), { width: 2 })]).combat)).toBe(false);
  });
  it('is false with no combat, no combatant id or an unknown id, and never throws', () => {
    expect(npcSelfRequirementHolds({ type: 'helplessTargetInReach' }, {}, [], {})).toBe(false);
    expect(npcSelfRequirementHolds({ type: 'helplessTargetInReach' }, {}, [], { combat: null, combatantId: 'me' })).toBe(false);
    const { combat } = world([mk('g', 1, creature([cond('grabbed')]))]);
    expect(holds(combat, 'nobody')).toBe(false);
  });
});
