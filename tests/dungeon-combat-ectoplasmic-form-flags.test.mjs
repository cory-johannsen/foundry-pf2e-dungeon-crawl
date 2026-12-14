import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { executeNpcSelfCandidate } from '../scripts/dungeon-combat.mjs';
import { settleTimedSelfState } from '../scripts/combat-leaves-2.mjs';
import { realItem, scene, installGlobals, cleanup, MODULE } from './helpers/timed-self-state-harness.mjs';

// #1743 live failure: AC 86 and 200 temp HP. The Wyrmwraith's own action item carries always-on
// `ActiveEffectLike add flags.system.ectoplasmicFormAC 43` (and TempHP 100) rules, so PF2e already
// derives the flags; the module's own setFlag of the same value was added on top of them.
let state;
beforeEach(() => { state = installGlobals(); });
afterEach(cleanup);
const cand = (item) => ({ type: 'npcSelf', itemId: item.id, family: 'timedSelfState', targetId: null });

/** What the effect's `@actor.flags.system.<name>` reads: the stored flag (flags.pf2e, aliased as flags.system)
 * with every ActiveEffectLike `add` rule of the actor's items applied on top, as PF2e data prep does. */
function derivedFlag(actor, name) {
  let value = actor.flags.pf2e?.[name] ?? actor.flags.system?.[name] ?? 0;
  for (const item of [...actor.items]) {
    for (const rule of item.system?.rules ?? []) {
      if (rule.key === 'ActiveEffectLike' && rule.mode === 'add' && rule.path === `flags.system.${name}`) value += rule.value;
    }
  }
  return value;
}

describe('Ectoplasmic Form does not double the item-derived flags', () => {
  for (const [who, ac, temp] of [['Wyrmwraith', 43, 100], ['Elder Wyrmwraith', 52, 125]]) {
    it(`${who}: the effect reads AC ${ac} and ${temp} temporary HP after the use`, async () => {
      const item = realItem(who, 'Ectoplasmic Form');
      const { combat, combatant, actor } = scene([item]);
      state.rolls = [3];
      expect(derivedFlag(actor, 'ectoplasmicFormAC')).toBe(ac);
      expect(await executeNpcSelfCandidate(combat, combatant, cand(item))).toMatchObject({ performed: true });
      expect(derivedFlag(actor, 'ectoplasmicFormAC')).toBe(ac);
      expect(derivedFlag(actor, 'ectoplasmicFormTempHP')).toBe(temp);
    });
  }
  it('a stale stored flag from an earlier run is cleared, not added to', async () => {
    const item = realItem('Wyrmwraith', 'Ectoplasmic Form');
    const { combat, combatant, actor } = scene([item]);
    actor.flags.pf2e = { ectoplasmicFormAC: 86, ectoplasmicFormTempHP: 200 };
    state.rolls = [3];
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    expect(derivedFlag(actor, 'ectoplasmicFormAC')).toBe(43);
    expect(derivedFlag(actor, 'ectoplasmicFormTempHP')).toBe(100);
  });
  it('an actor whose items do not supply the flags still gets them written (43 and 100)', async () => {
    const item = realItem('Wyrmwraith', 'Ectoplasmic Form');
    item.system = { ...item.system, rules: [] };
    const { combat, combatant, actor } = scene([item]);
    state.rolls = [3];
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    expect(derivedFlag(actor, 'ectoplasmicFormAC')).toBe(43);
    expect(derivedFlag(actor, 'ectoplasmicFormTempHP')).toBe(100);
  });
  // Written after the code (mutation survivors): only an ActiveEffectLike `add` supplies a flag.
  it.each([
    ['a rule of another key', { key: 'FlatModifier', mode: 'add' }],
    ['an ActiveEffectLike override', { key: 'ActiveEffectLike', mode: 'override' }],
  ])('%s does not count as supplying the flag: it is written', async (_label, change) => {
    const item = realItem('Wyrmwraith', 'Ectoplasmic Form');
    item.system = { ...item.system, rules: item.system.rules.map((r) => (r.path?.startsWith('flags.system.') ? { ...r, ...change } : r)) };
    const { combat, combatant, actor } = scene([item]);
    state.rolls = [3];
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    expect(actor.flags.pf2e).toEqual({ ectoplasmicFormAC: 43, ectoplasmicFormTempHP: 100 });
  });
  it('the flags still clear when the form ends', async () => {
    const item = realItem('Wyrmwraith', 'Ectoplasmic Form');
    const { combat, combatant, actor } = scene([item]);
    state.rolls = [3];
    await executeNpcSelfCandidate(combat, combatant, cand(item));
    const effect = actor.effects.find((e) => e.flags?.[MODULE]?.timedSelfState);
    await settleTimedSelfState(effect, { reason: 'expired', combat });
    expect(actor.flags.pf2e?.ectoplasmicFormAC).toBeUndefined();
  });
});
