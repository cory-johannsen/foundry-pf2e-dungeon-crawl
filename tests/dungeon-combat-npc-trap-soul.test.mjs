// tests/dungeon-combat-npc-trap-soul.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { executeNpcSelfCandidate, computeNpcSelfEntries } from '../scripts/dungeon-combat.mjs';

// #1064: Trap Soul on the real demilich text (Fortitude DC 38, ten gems).
const slice = JSON.parse(readFileSync(new URL('./fixtures/npc-dying-abilities-slice.json', import.meta.url), 'utf8'));
const MODULE = 'pf2e-dungeon-crawl';
const G = 100;
const NOW = 800_000;
const DEGREES = ['criticalFailure', 'failure', 'success', 'criticalSuccess'];

function flagStore(initial = {}) {
  const store = { ...initial };
  return {
    store,
    getFlag: vi.fn((m, k) => (m === MODULE ? store[k] : undefined)),
    setFlag: vi.fn(async (m, k, v) => { if (m === MODULE) store[k] = v; }),
    unsetFlag: vi.fn(async (m, k) => { if (m === MODULE) delete store[k]; }),
  };
}

function victim(id, gx, gy, { type = 'character', level = 9, outcome = 'failure', calls = [], deleteFails = false, drained } = {}) {
  const cond = { dying: { value: 2 } };
  if (drained) cond.drained = { value: drained };
  const actor = {
    type, uuid: `Actor.${id}`, name: id, level, traits: new Set(),
    system: { attributes: { hp: { value: 0, max: 20 } }, traits: { value: [] }, details: { level: { value: level } } },
    getCondition: (slug) => cond[slug] ?? null,
    increaseCondition: vi.fn(async (slug, opts = {}) => { cond[slug] = { value: (cond[slug]?.value ?? 0) + (opts.value ?? 1) }; }),
    update: vi.fn(async () => {}),
    toggleStatusEffect: vi.fn(async () => { calls.push('kill'); }),
    saves: { fortitude: { roll: vi.fn(async () => { calls.push('save'); return { degreeOfSuccess: DEGREES.indexOf(outcome) }; }) } },
    cond,
    ...flagStore(),
  };
  const token = {
    id: `t-${id}`, x: gx * G, y: gy * G, width: 1, height: 1, disposition: 1, uuid: `Scene.s.Token.t-${id}`, getFlag: () => undefined,
    delete: vi.fn(async () => { calls.push('delete'); if (deleteFails) throw new Error('locked'); }),
  };
  const c = { id, name: id, isDefeated: false, actor, token, getFlag: () => undefined, toggleDefeated: vi.fn(async () => { c.isDefeated = true; calls.push('kill'); }) };
  return c;
}

function setup(target, { gems, calls = [] } = {}) {
  const row = slice['Trap Soul'][0];
  const item = { ...structuredClone(row.item), id: 'ts1', slug: null, uuid: 'Actor.lich.Item.ts1', update: vi.fn(), toMessage: vi.fn(async () => {}) };
  const flags = flagStore(gems ? { trapSoulGems: gems } : {});
  const actor = {
    type: 'npc', uuid: 'Actor.lich', name: 'Demilich', traits: new Set(), level: 18,
    items: [item], itemTypes: { action: [item], effect: [], melee: [] },
    system: { attributes: { hp: { value: 100, max: 100 } }, traits: { value: [] } },
    getCondition: () => null, ...flags,
  };
  const origSet = actor.setFlag;
  actor.setFlag = vi.fn(async (m, k, v) => { if (k === 'trapSoulGems') calls.push('gem'); return origSet(m, k, v); });
  const token = { id: 't-lich', uuid: 'Scene.s.Token.t-lich', x: 5 * G, y: 5 * G, width: 1, height: 1, disposition: -1, getFlag: () => undefined };
  const lich = { id: 'lich', name: 'Demilich', isDefeated: false, actor, token, getFlag: () => undefined };
  const combat = {
    id: 'c', round: 1, turn: 0, combatants: [lich, target], getFlag: () => undefined, setFlag: vi.fn(),
    scene: { grid: { size: G, distance: 5 }, width: 30 * G, height: 30 * G, walls: { contents: [] }, tokens: [token, target.token] },
  };
  lich.parent = combat;
  return { combat, lich, actor, item, flags };
}

const cand = (targetId) => ({ type: 'npcSelf', itemId: 'ts1', family: 'dyingTrap', targetId });
const contents = () => globalThis.ChatMessage.create.mock.calls.map(([m]) => m);

beforeEach(() => {
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1 } };
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: vi.fn(() => [{ id: 'gm1' }]) };
  globalThis.game = { messages: { contents: [] }, time: { worldTime: NOW }, users: { activeGM: { isSelf: true } } };
  globalThis.CONFIG = { PF2E: { actionTraits: {}, effectTraits: {} } };
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'debug').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

describe('Trap Soul execution (#1064)', () => {
  it('critical success: no effect, the creature stays, the gem is still consumed', async () => {
    const t = victim('pc', 9, 5, { outcome: 'criticalSuccess' });
    const { combat, lich, actor } = setup(t);
    const r = await executeNpcSelfCandidate(combat, lich, cand('pc'));
    expect(r).toMatchObject({ performed: true, degree: 'criticalSuccess', trapped: false });
    expect(t.actor.increaseCondition).not.toHaveBeenCalled();
    expect(t.token.delete).not.toHaveBeenCalled();
    expect(actor.store.trapSoulGems).toMatchObject({ used: 1, max: 10 });
    expect(actor.store.soulTrapped).toBeUndefined();
  });

  it('success: Drained 2, the creature lives and keeps its token', async () => {
    const t = victim('pc', 9, 5, { outcome: 'success' });
    const { combat, lich, actor } = setup(t);
    const r = await executeNpcSelfCandidate(combat, lich, cand('pc'));
    expect(r).toMatchObject({ performed: true, degree: 'success', trapped: false, drained: 2 });
    expect(t.actor.increaseCondition).toHaveBeenCalledWith('drained', { value: 2 });
    expect(t.actor.cond.drained.value).toBe(2);
    expect(t.token.delete).not.toHaveBeenCalled();
    expect(t.actor.toggleStatusEffect).not.toHaveBeenCalled();
    expect(actor.store.trapSoulGems.used).toBe(1);
  });

  it.each(['failure', 'criticalFailure'])('%s: the creature dies, the soul is recorded, announced, and the token deleted last', async (outcome) => {
    const calls = [];
    const t = victim('pc', 9, 5, { outcome, calls, level: 11 });
    const { combat, lich, actor } = setup(t, { calls });
    const r = await executeNpcSelfCandidate(combat, lich, cand('pc'));
    expect(r).toMatchObject({ performed: true, degree: outcome, trapped: true });
    expect(t.actor.toggleStatusEffect).toHaveBeenCalledWith('dead', { active: true, overlay: true });
    expect(actor.store.soulTrapped).toEqual([{ name: 'pc', level: 11, uuid: 'Actor.pc', atWorldTime: NOW }]);
    const msgs = contents();
    expect(msgs.filter((m) => !m.whisper).some((m) => m.content.includes('pc') && m.content.includes('dust'))).toBe(true);
    const gm = msgs.filter((m) => m.whisper);
    expect(gm).toHaveLength(1);
    expect(gm[0].whisper).toEqual(['gm1']);
    // gem first, then the save, then the death, the announcement and only then the token delete
    expect(calls).toEqual(['gem', 'save', 'kill', 'delete']);
    expect(globalThis.ChatMessage.create.mock.invocationCallOrder[0]).toBeLessThan(t.token.delete.mock.invocationCallOrder[0]);
  });

  it('appends to an existing soulTrapped list', async () => {
    const t = victim('pc', 9, 5);
    const s = setup(t);
    s.actor.store.soulTrapped = [{ name: 'old', level: 3, uuid: 'Actor.old', atWorldTime: 5 }];
    await executeNpcSelfCandidate(s.combat, s.lich, cand('pc'));
    expect(s.actor.store.soulTrapped.map((e) => e.name)).toEqual(['old', 'pc']);
  });

  it('an NPC victim dies through the defeat seam', async () => {
    const t = victim('orc', 9, 5, { type: 'npc' });
    const { combat, lich } = setup(t);
    await executeNpcSelfCandidate(combat, lich, cand('orc'));
    expect(t.toggleDefeated).toHaveBeenCalled();
    expect(t.token.delete).toHaveBeenCalled();
  });

  it('a thrown token delete is reported to the GM and the soul entry is still written', async () => {
    const t = victim('pc', 9, 5, { deleteFails: true });
    const { combat, lich, actor } = setup(t);
    const r = await executeNpcSelfCandidate(combat, lich, cand('pc'));
    expect(r).toMatchObject({ performed: true, trapped: true });
    expect(r.gmNote).toContain('token');
    expect(actor.store.soulTrapped).toHaveLength(1);
  });

  it('a stale target (healed) aborts with no gem used and no save rolled', async () => {
    const t = victim('pc', 9, 5);
    const { combat, lich, actor, item } = setup(t);
    delete t.actor.cond.dying;
    expect(await executeNpcSelfCandidate(combat, lich, cand('pc'))).toEqual({ performed: false });
    expect(t.actor.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(actor.store.trapSoulGems).toBeUndefined();
    expect(item.toMessage).not.toHaveBeenCalled();
  });

  it('a level 18 target aborts', async () => {
    const t = victim('big', 9, 5, { level: 18 });
    const { combat, lich } = setup(t);
    expect(await executeNpcSelfCandidate(combat, lich, cand('big'))).toEqual({ performed: false });
  });

  it('gem arithmetic: the tenth works, the eleventh aborts, and the daily reset restores them', async () => {
    const t = victim('pc', 9, 5, { outcome: 'criticalSuccess' });
    const { combat, lich, actor } = setup(t, { gems: { used: 9, max: 10, resetAt: NOW + 100 } });
    expect(await executeNpcSelfCandidate(combat, lich, cand('pc'))).toMatchObject({ performed: true });
    expect(actor.store.trapSoulGems.used).toBe(10);
    expect(await executeNpcSelfCandidate(combat, lich, cand('pc'))).toEqual({ performed: false });
    expect(actor.store.trapSoulGems.used).toBe(10);
    globalThis.game.time.worldTime = NOW + 100;
    expect(await computeNpcSelfEntries(combat, lich, 1)).toHaveLength(1);
    expect(await executeNpcSelfCandidate(combat, lich, cand('pc'))).toMatchObject({ performed: true });
    expect(actor.store.trapSoulGems).toMatchObject({ used: 1, resetAt: NOW + 100 + 86400 });
  });

  it('never spends the item\'s own frequency and posts the usage card', async () => {
    const t = victim('pc', 9, 5, { outcome: 'criticalSuccess' });
    const { combat, lich, item } = setup(t);
    await executeNpcSelfCandidate(combat, lich, cand('pc'));
    expect(item.update).not.toHaveBeenCalled();
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
});
