// tests/ability-memory.test.mjs
import { describe, it, expect } from 'vitest';
import {
  getAbilityMemory, setAbilityMemory, clearAbilityMemory, clearAllAbilityMemory,
} from '../scripts/ability-memory.mjs';
import { __test__npcSelfRequirementHolds as holds } from '../scripts/dungeon-combat.mjs';

// #1672: the per-combat ability memory store (a combat flag shaped like abilityRecharge).
// Foundry's setFlag merges plain objects: a key missing from the new value is NOT deleted unless sent as a `-=key` marker.
function fakeCombat() {
  const flags = {};
  const merge = (dst, src) => {
    const out = { ...dst };
    for (const [k, v] of Object.entries(src)) {
      if (k.startsWith('-=')) delete out[k.slice(2)];
      else if (v && typeof v === 'object' && !Array.isArray(v)) out[k] = merge(out[k] ?? {}, v);
      else out[k] = v;
    }
    return out;
  };
  return {
    flags,
    getFlag: (_m, key) => flags[key],
    setFlag: async (_m, key, value) => { flags[key] = merge(flags[key] ?? {}, value); },
    unsetFlag: async (_m, key) => { delete flags[key]; },
  };
}

describe('ability memory store (#1672)', () => {
  it('reads null when nothing is stored', () => {
    expect(getAbilityMemory(fakeCombat(), 'c1', 'flay')).toBeNull();
  });
  it('round-trips a value per combatant and key', async () => {
    const combat = fakeCombat();
    await setAbilityMemory(combat, 'c1', 'flay', 'succeeded');
    expect(getAbilityMemory(combat, 'c1', 'flay')).toBe('succeeded');
    expect(getAbilityMemory(combat, 'c2', 'flay')).toBeNull();
    expect(getAbilityMemory(combat, 'c1', 'other')).toBeNull();
  });
  it('clears one key without touching other keys or combatants', async () => {
    const combat = fakeCombat();
    await setAbilityMemory(combat, 'c1', 'flay', 'succeeded');
    await setAbilityMemory(combat, 'c1', 'other', 'x');
    await setAbilityMemory(combat, 'c2', 'flay', 'succeeded');
    await clearAbilityMemory(combat, 'c1', 'flay');
    expect(getAbilityMemory(combat, 'c1', 'flay')).toBeNull();
    expect(getAbilityMemory(combat, 'c1', 'other')).toBe('x');
    expect(getAbilityMemory(combat, 'c2', 'flay')).toBe('succeeded');
  });
  it('clears every key', async () => {
    const combat = fakeCombat();
    await setAbilityMemory(combat, 'c1', 'flay', 'succeeded');
    await setAbilityMemory(combat, 'c2', 'flay', 'succeeded');
    await clearAllAbilityMemory(combat);
    expect(getAbilityMemory(combat, 'c1', 'flay')).toBeNull();
    expect(getAbilityMemory(combat, 'c2', 'flay')).toBeNull();
  });
  it('tolerates a missing combat', async () => {
    expect(getAbilityMemory(null, 'c1', 'flay')).toBeNull();
    await clearAllAbilityMemory(null);
  });
});

describe('clearing under Foundry merge semantics (#1672)', () => {
  it('actually removes the key from the stored flag', async () => {
    const combat = fakeCombat();
    await setAbilityMemory(combat, 'c1', 'flay', 'succeeded');
    await setAbilityMemory(combat, 'c1', 'other', 'x');
    await clearAbilityMemory(combat, 'c1', 'flay');
    expect(getAbilityMemory(combat, 'c1', 'flay')).toBeNull();
    expect(getAbilityMemory(combat, 'c1', 'other')).toBe('x');
  });
});

describe('abilityUsedSince requirement evaluation (#1672)', () => {
  const predicate = { type: 'abilityUsedSince', memory: 'flay', state: 'succeeded' };
  const actor = {};
  it('is true only when the memory equals the state', async () => {
    const combat = fakeCombat();
    const ctx = { combat, combatantId: 'c1' };
    expect(holds(predicate, actor, [], ctx)).toBe(false);
    await setAbilityMemory(combat, 'c1', 'flay', 'succeeded');
    expect(holds(predicate, actor, [], ctx)).toBe(true);
    await clearAbilityMemory(combat, 'c1', 'flay');
    expect(holds(predicate, actor, [], ctx)).toBe(false);
  });
  it('is false for another combatant, and without a context', async () => {
    const combat = fakeCombat();
    await setAbilityMemory(combat, 'c1', 'flay', 'succeeded');
    expect(holds(predicate, actor, [], { combat, combatantId: 'c2' })).toBe(false);
    expect(holds(predicate, actor, [])).toBe(false);
  });
});
