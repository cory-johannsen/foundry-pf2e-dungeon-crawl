// tests/npc-check-heal.test.mjs
// #1176: the check-then-heal recognizer, pinned to the real Tinker texts.
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import {
  parseCheckHeal, explainCheckHealMiss, applyLevelGate, chooseTinkerDamageType, describeCheckHeal,
} from '../scripts/npc-check-heal.mjs';
import { parseSelfAbility, describeNpcSelfAbility } from '../scripts/npc-self-parse.mjs';

const { entries } = JSON.parse(readFileSync(new URL('./fixtures/npc-self-ability-slice.json', import.meta.url), 'utf8'));
function real(actor, name) {
  const entry = entries.find((e) => e.actor === actor && e.name === name);
  if (!entry) throw new Error(`fixture has no ${actor}: ${name}`);
  return entry.item;
}
const withText = (item, fn) => ({ ...item, system: { ...item.system, description: { value: fn(item.system.description.value) } } });
const INST = 'Compendium.pf2e.bestiary-effects.Item.TEzLEXBZzNCp6flg';
const UNCANNY = 'Compendium.pf2e.bestiary-effects.Item.BTSstQAn4Xlm1PWV';

describe('parseCheckHeal (#1176)', () => {
  it('parses Instinctual Tinker (Warped Brew Morlock, [untyped] crit failure)', () => {
    expect(parseCheckHeal(real('Warped Brew Morlock', 'Instinctual Tinker'))).toEqual({
      cost: 2, skill: 'crafting', against: 'fortitudeDC', targetKinds: ['construct', 'hazard'], reach: 5,
      levelGate: { factor: 2, mode: 'noSuccess' }, repairLimit: false, stakePick: null,
      degrees: {
        criticalSuccess: { heal: '4d6', damage: null, effectUuid: INST, durationSeconds: 60 },
        success: { heal: '2d6', damage: null },
        failure: null,
        criticalFailure: { selfDamage: '2d6' },
      },
    });
  });

  it('parses Instinctual Tinker for the plain Morlock ([2d6] crit failure) and Vool (stake-pick tail ignored)', () => {
    for (const actor of ['Morlock', 'Vool']) {
      const d = parseCheckHeal(real(actor, 'Instinctual Tinker'));
      expect(d).toMatchObject({ cost: 2, levelGate: { mode: 'noSuccess' }, repairLimit: false });
      expect(d.degrees.criticalFailure).toEqual({ selfDamage: '2d6' });
      expect(d.degrees.criticalSuccess.effectUuid).toBe(INST);
    }
  });

  it('reports the stake-pick repair tail as stakePick (#1249): Vool only', () => {
    expect(parseCheckHeal(real('Vool', 'Instinctual Tinker')).stakePick).toEqual({ skill: 'crafting', dc: 20 });
    expect(parseCheckHeal(real('Morlock', 'Instinctual Tinker')).stakePick).toBeNull();
    expect(parseCheckHeal(real('Warped Brew Morlock', 'Instinctual Tinker')).stakePick).toBeNull();
  });

  it('a stake-pick tail with another DC still rejects the whole ability (closed grammar)', () => {
    const vool = real('Vool', 'Instinctual Tinker');
    expect(parseCheckHeal(withText(vool, (h) => h.replace('dc:20', 'dc:25')))).toBeNull();
  });

  it('parses Uncanny Tinker with the repair limit, damage option and success effect', () => {
    expect(parseCheckHeal(real('Morlock Engineer', 'Uncanny Tinker'))).toEqual({
      cost: 2, skill: 'crafting', against: 'fortitudeDC', targetKinds: ['construct', 'hazard'], reach: 5,
      levelGate: { factor: 2, mode: 'noBetterThanFailure' }, repairLimit: true, stakePick: null,
      degrees: {
        criticalSuccess: { heal: '8d6', damage: '8d6', effectUuid: UNCANNY, durationSeconds: 60 },
        success: { heal: '4d6', damage: '4d6', effectUuid: UNCANNY, durationSeconds: 60 },
        failure: null,
        criticalFailure: { selfDamage: '3d6' },
      },
    });
  });

  it('rejects near misses and says why', () => {
    const base = real('Morlock', 'Instinctual Tinker');
    const cases = {
      'wrong skill': withText(base, (h) => h.replace('crafting|defense:fortitude', 'arcana|defense:fortitude')),
      'wrong DC': withText(base, (h) => h.replace('defense:fortitude', 'defense:reflex')),
      'missing gate sentence': withText(base, (h) => h.replace(/The morlock can't succeed[^<]*/, '')),
      'extra trailing sentence': withText(base, (h) => `${h}<p>The morlock then dances.</p>`),
      'changed degree wording': withText(base, (h) => h.replace('The target gains', 'The target loses')),
      'non-dice formula': withText(base, (h) => h.replace('4d6[healing]', '@actor.level[healing]')),
    };
    for (const [label, item] of Object.entries(cases)) {
      expect(parseCheckHeal(item), label).toBeNull();
      expect(explainCheckHealMiss(item), label).toEqual(expect.any(String));
    }
    expect(parseCheckHeal({ ...base, type: 'melee' })).toBeNull();
    expect(parseCheckHeal(null)).toBeNull();
    expect(explainCheckHealMiss(real('Dero Stalker', 'Dero Medicine'))).toBeNull();
  });

  it('rejects the 4-action cost and a non-action item', () => {
    const base = real('Morlock', 'Instinctual Tinker');
    expect(parseCheckHeal({ ...base, system: { ...base.system, actions: { value: 4 } } })).toBeNull();
    expect(parseCheckHeal({ ...base, system: { ...base.system, actions: { value: null } } })).toBeNull();
  });
});

describe('applyLevelGate (#1176)', () => {
  const gate = { factor: 2, mode: 'noSuccess' };
  it('downgrades success and critical success above double level', () => {
    expect(applyLevelGate({ degree: 'success', targetLevel: 5, actorLevel: 2, gate })).toBe('failure');
    expect(applyLevelGate({ degree: 'criticalSuccess', targetLevel: 5, actorLevel: 2, gate })).toBe('failure');
  });
  it('leaves failure and critical failure alone', () => {
    expect(applyLevelGate({ degree: 'failure', targetLevel: 9, actorLevel: 2, gate })).toBe('failure');
    expect(applyLevelGate({ degree: 'criticalFailure', targetLevel: 9, actorLevel: 2, gate })).toBe('criticalFailure');
  });
  it('allows a target at exactly double', () => {
    expect(applyLevelGate({ degree: 'criticalSuccess', targetLevel: 4, actorLevel: 2, gate })).toBe('criticalSuccess');
  });
});

describe('chooseTinkerDamageType (#1176)', () => {
  const t = (weaknesses) => ({ actor: { system: { attributes: { weaknesses } } } });
  it('defaults to bludgeoning', () => expect(chooseTinkerDamageType(t([]))).toBe('bludgeoning'));
  it('picks the highest weakness among the three', () => {
    expect(chooseTinkerDamageType(t([{ type: 'piercing', value: 5 }, { type: 'slashing', value: 8 }, { type: 'fire', value: 20 }]))).toBe('slashing');
  });
  it('ties go to bludgeoning, then piercing', () => {
    expect(chooseTinkerDamageType(t([{ type: 'bludgeoning', value: 5 }, { type: 'piercing', value: 5 }]))).toBe('bludgeoning');
    expect(chooseTinkerDamageType(t([{ type: 'piercing', value: 5 }, { type: 'slashing', value: 5 }]))).toBe('piercing');
  });
});

describe('describeCheckHeal (#1176)', () => {
  const d = parseCheckHeal(real('Morlock Engineer', 'Uncanny Tinker'));
  it('is deterministic for repair and damage', () => {
    expect(describeCheckHeal(d, { mode: 'heal', targetName: 'Clockwork Dancer', dc: 19 }))
      .toBe('Tinker: repair Clockwork Dancer (Crafting vs Fortitude DC 19) -- heal 8d6/4d6, +1 attack on success');
    expect(describeCheckHeal(d, { mode: 'damage', targetName: 'Golem', dc: 25, gateNote: "can't do better than failure: target level 9 > 2x4" }))
      .toBe("Tinker: damage Golem (Crafting vs Fortitude DC 25) -- 8d6/4d6 -- can't do better than failure: target level 9 > 2x4");
  });
});

describe('parseSelfAbility integration (#1176)', () => {
  it('returns the checkHeal family for the Tinker abilities', () => {
    const parsed = parseSelfAbility(real('Morlock Engineer', 'Uncanny Tinker'));
    expect(parsed).toMatchObject({ family: 'checkHeal', cost: 2, frequency: null, requirements: [] });
    expect(parsed.params.degrees.success.heal).toBe('4d6');
    expect(describeNpcSelfAbility(parsed, {})).toMatch(/^Tinker:/);
  });
  it('leaves Dero Medicine and a non-tinker action unchanged', () => {
    expect(parseSelfAbility(real('Dero Stalker', 'Dero Medicine'))).toMatchObject({ family: 'allyHeal' });
    expect(parseSelfAbility({ type: 'action', name: 'Nothing', system: { actions: { value: 1 }, traits: { value: [] }, description: { value: '<p>Hi.</p>' } } })).toBeNull();
  });
});
