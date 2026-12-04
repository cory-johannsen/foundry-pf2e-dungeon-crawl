// tests/npc-check-heal-repair.test.mjs
// #1176: the once-until-Repaired limit is cleared by a successful Repair and by the GM API.
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanupAgentSelfEffects } from '../scripts/dungeon-combat.mjs';
import { isRepairSuccess, clearTinkerLimit, handleRepairForTinker } from '../scripts/npc-check-heal.mjs';

const MSG = JSON.parse(readFileSync(new URL('./fixtures/pf2e-repair-messages.json', import.meta.url), 'utf8'));
const MODULE_ID = 'pf2e-dungeon-crawl';

function actor({ flagged = true } = {}) {
  const a = {
    uuid: 'Actor.golem',
    flags: flagged ? { [MODULE_ID]: { tinkerRepaired: { round: 1 } } } : {},
    unsetFlag: vi.fn(async (scope, key) => { delete a.flags[scope]?.[key]; }),
  };
  return a;
}

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });

describe('isRepairSuccess', () => {
  it('accepts a Repair success and critical success and names the target', () => {
    expect(isRepairSuccess(MSG.success)).toEqual({ targetUuid: 'Actor.golem' });
    expect(isRepairSuccess(MSG.criticalSuccess)).toEqual({ targetUuid: 'Actor.golem' });
  });
  it('rejects failures, other actions, missing targets and junk', () => {
    for (const key of ['failure', 'criticalFailure', 'otherAction', 'noTarget']) expect(isRepairSuccess(MSG[key]), key).toBeNull();
    expect(isRepairSuccess(null)).toBeNull();
    expect(isRepairSuccess({})).toBeNull();
  });
});

describe('clearTinkerLimit', () => {
  it('clears a flagged actor (or its token) and reports it', async () => {
    const a = actor();
    expect(await clearTinkerLimit(a)).toBe(true);
    expect(a.unsetFlag).toHaveBeenCalledWith(MODULE_ID, 'tinkerRepaired');
    const b = actor();
    expect(await clearTinkerLimit({ actor: b })).toBe(true);
  });
  it('does nothing to an unflagged actor, or on a thrown error', async () => {
    const a = actor({ flagged: false });
    expect(await clearTinkerLimit(a)).toBe(false);
    expect(a.unsetFlag).not.toHaveBeenCalled();
    const bad = actor();
    bad.unsetFlag = vi.fn(async () => { throw new Error('boom'); });
    expect(await clearTinkerLimit(bad)).toBe(false);
    expect(await clearTinkerLimit(null)).toBe(false);
  });
});

describe('handleRepairForTinker', () => {
  it('clears the flag on a successful Repair, from the active GM only', async () => {
    const a = actor();
    const fromUuid = vi.fn(async () => a);
    await handleRepairForTinker(MSG.success, { isActiveGm: false, fromUuid });
    expect(a.unsetFlag).not.toHaveBeenCalled();
    await handleRepairForTinker(MSG.criticalSuccess, { isActiveGm: true, fromUuid });
    expect(a.unsetFlag).toHaveBeenCalledTimes(1);
  });
  it('ignores a failed Repair, a Repair on an unflagged target, and swallows hook errors', async () => {
    const a = actor();
    await handleRepairForTinker(MSG.failure, { isActiveGm: true, fromUuid: async () => a });
    expect(a.unsetFlag).not.toHaveBeenCalled();
    const clean = actor({ flagged: false });
    await handleRepairForTinker(MSG.success, { isActiveGm: true, fromUuid: async () => clean });
    expect(clean.unsetFlag).not.toHaveBeenCalled();
    await expect(handleRepairForTinker(MSG.success, { isActiveGm: true, fromUuid: async () => { throw new Error('x'); } })).resolves.toBeUndefined();
  });
});

describe('combat end', () => {
  it('leaves the repair flag in place', async () => {
    const a = actor();
    a.itemTypes = { effect: [] };
    a.items = [];
    a.deleteEmbeddedDocuments = vi.fn(async () => []);
    await cleanupAgentSelfEffects({ combatants: [{ id: 'g', actor: a }] });
    expect(a.unsetFlag).not.toHaveBeenCalled();
    expect(a.flags[MODULE_ID].tinkerRepaired).toBeTruthy();
  });
});
