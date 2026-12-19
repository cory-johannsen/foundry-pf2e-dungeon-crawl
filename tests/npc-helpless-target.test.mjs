// tests/npc-helpless-target.test.mjs
import { describe, it, expect } from 'vitest';
import { HELPLESS_CONDITIONS, isHelplessTarget, helplessTargetsInReach, helplessInReachOfCombatant } from '../scripts/npc-helpless-target.mjs';

// #2944: the "helpless victim in reach" predicate shared by drainCandidates and the Requirements gate.
// Condition shapes: live (`actor.conditions` iterable of ConditionPF2e with `.slug`, a Collection/Set/Array)
// and compendium (embedded condition items in `itemTypes.condition`, `system.slug`).
const has = (actor, slug) => Array.from(actor?.conditions ?? []).some((c) => c.slug === slug);
const liveArray = (...slugs) => ({ conditions: slugs.map((slug) => ({ slug })) });
const liveSet = (...slugs) => ({ conditions: new Set(slugs.map((slug) => ({ slug }))) });
const liveMap = (...slugs) => { const m = new Map(slugs.map((slug) => [slug, { slug }])); return { conditions: { [Symbol.iterator]: () => m.values() } }; };
const user = { id: 'u', token: { id: 'ut' } };
const foe = (id, actor, extra = {}) => ({ id, actor, token: { id: `t${id}` }, isDefeated: false, ...extra });

describe('HELPLESS_CONDITIONS', () => {
  it('is exactly Grabbed, Paralyzed, Restrained, Unconscious', () => {
    expect([...HELPLESS_CONDITIONS].sort()).toEqual(['grabbed', 'paralyzed', 'restrained', 'unconscious']);
  });
});

describe('isHelplessTarget', () => {
  it.each(['grabbed', 'paralyzed', 'restrained', 'unconscious'])('%s alone qualifies (live Array, Set, Collection-like)', (slug) => {
    expect(isHelplessTarget(liveArray(slug), has)).toBe(true);
    expect(isHelplessTarget(liveSet(slug), has)).toBe(true);
    expect(isHelplessTarget(liveMap(slug), has)).toBe(true);
  });
  it.each(['prone', 'frightened', 'dying', 'blinded'])('%s does not qualify, nor does no condition', (slug) => {
    expect(isHelplessTarget(liveArray(slug), has)).toBe(false);
    expect(isHelplessTarget(liveArray(), has)).toBe(false);
    expect(isHelplessTarget({}, has)).toBe(false);
  });
  it('is false for a missing actor and never throws', () => {
    expect(isHelplessTarget(null, has)).toBe(false);
    expect(isHelplessTarget(undefined, has)).toBe(false);
  });
  it('never calls hasCondition for a missing actor (a strict reader that throws on null)', () => {
    const strict = (a, slug) => a.conditions.some((c) => c.slug === slug);
    expect(isHelplessTarget(null, strict)).toBe(false);
  });
  it('reads conditions only through the injected hasCondition (compendium-shaped item list too)', () => {
    const compendium = { itemTypes: { condition: [{ slug: 'grabbed', system: { slug: 'grabbed' } }] } };
    const viaItems = (a, slug) => (a?.itemTypes?.condition ?? []).some((i) => i.system.slug === slug);
    expect(isHelplessTarget(compendium, viaItems)).toBe(true);
    expect(isHelplessTarget(compendium, () => false)).toBe(false);
  });
});

describe('helplessTargetsInReach', () => {
  const deps = (distances, reachFeet = 5) => ({ hasCondition: has, reachFeet, distanceFeet: (_u, t) => distances[t.id.slice(1)] });
  it('keeps helpless creatures in reach, drops free, defeated and actor-less ones, preserves order', () => {
    const pool = [
      foe('a', liveArray('grabbed')), foe('b', liveArray('prone')), foe('c', liveArray('restrained'), { isDefeated: true }),
      foe('d', null), foe('e', liveSet('unconscious')), foe('f', liveArray('paralyzed')),
    ];
    const out = helplessTargetsInReach(user, pool, deps({ a: 5, b: 5, c: 5, d: 5, e: 0, f: 5 }));
    expect(out.map((c) => c.id)).toEqual(['a', 'e', 'f']);
  });
  it('counts a target at exactly reach but not one past it (5 vs 5.01)', () => {
    const pool = [foe('x', liveArray('grabbed')), foe('y', liveArray('grabbed'))];
    expect(helplessTargetsInReach(user, pool, deps({ x: 5, y: 5.01 })).map((c) => c.id)).toEqual(['x']);
  });
  it('uses the distance function (footprint aware): a Large target 5 ft edge to edge qualifies', () => {
    const large = foe('big', liveArray('grabbed'));
    expect(helplessTargetsInReach(user, [large], deps({ big: 5 }, 5))).toHaveLength(1);
    expect(helplessTargetsInReach(user, [large], deps({ big: 10 }, 5))).toHaveLength(0);
  });
  it('honors a longer reach', () => {
    expect(helplessTargetsInReach(user, [foe('x', liveArray('grabbed'))], deps({ x: 10 }, 10))).toHaveLength(1);
  });
  it('an empty or missing pool yields nothing', () => {
    expect(helplessTargetsInReach(user, [], deps({}))).toEqual([]);
    expect(helplessTargetsInReach(user, null, deps({}))).toEqual([]);
  });
});

describe('helplessInReachOfCombatant', () => {
  const base = (over = {}) => {
    const me = { id: 'me', actor: { n: 'npc' }, token: { id: 'mt' } };
    const target = foe('v', liveArray('grabbed'));
    const combat = { id: 'cb', scene: { grid: { size: 100, distance: 5 } }, combatants: [me, target] };
    return {
      combat, me, target,
      deps: {
        combatantById: (c, id) => c.combatants.find((x) => x.id === id) ?? null,
        combatantOpponents: (c, who) => c.combatants.filter((x) => x.id !== who.id),
        hasCondition: has,
        distanceFeet: () => 5,
        reachOf: () => 5,
        ...over,
      },
    };
  };
  it('is true with a helpless opponent in reach', () => {
    const { combat, deps } = base();
    expect(helplessInReachOfCombatant(combat, 'me', deps)).toBe(true);
  });
  it('is false with no combat, no combatant id, an unknown combatant or no token', () => {
    const { combat, deps } = base();
    expect(helplessInReachOfCombatant(null, 'me', deps)).toBe(false);
    expect(helplessInReachOfCombatant(combat, undefined, deps)).toBe(false);
    expect(helplessInReachOfCombatant(combat, 'ghost', deps)).toBe(false);
    combat.combatants[0].token = null;
    expect(helplessInReachOfCombatant(combat, 'me', deps)).toBe(false);
  });
  it('is false with the only helpless creature out of reach, and never throws', () => {
    const { combat, deps } = base({ distanceFeet: () => 10 });
    expect(helplessInReachOfCombatant(combat, 'me', deps)).toBe(false);
    expect(helplessInReachOfCombatant({}, 'me', deps)).toBe(false);
  });
});
