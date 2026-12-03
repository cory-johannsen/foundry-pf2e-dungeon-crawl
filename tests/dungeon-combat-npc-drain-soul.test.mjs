// tests/dungeon-combat-npc-drain-soul.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { executeNpcSelfCandidate, raiseDoomed } from '../scripts/dungeon-combat.mjs';

// #1064: Drain Soul execution on the real soul eater text (Will DC 25).
const slice = JSON.parse(readFileSync(new URL('./fixtures/npc-dying-abilities-slice.json', import.meta.url), 'utf8'));
const MODULE = 'pf2e-dungeon-crawl';
const G = 100;
const NOW = 700_000;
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

/** A dying creature whose conditions really change when increased. */
function victim(id, gx, gy, { type = 'character', dying = 2, doomed = 0, outcome = 'failure', disposition = 1, rejectDoomed = false } = {}) {
  const cond = { dying: { value: dying } };
  if (doomed) cond.doomed = { value: doomed };
  const actorFlags = flagStore();
  const actor = {
    type, uuid: `Actor.${id}`, name: id, level: 5, traits: new Set(),
    system: { attributes: { hp: { value: 0, max: 20 } }, traits: { value: [] }, details: { level: { value: 5 } } },
    getCondition: (slug) => cond[slug] ?? null,
    increaseCondition: vi.fn(async (slug, opts = {}) => {
      if (slug === 'doomed' && rejectDoomed) throw new Error('boom');
      const max = opts.max ?? 4;
      cond[slug] = { value: Math.min((cond[slug]?.value ?? 0) + 1, max) };
    }),
    update: vi.fn(async () => {}),
    toggleStatusEffect: vi.fn(async () => {}),
    saves: { will: { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(outcome) })) } },
    ...actorFlags,
    cond,
  };
  const tokenFlags = flagStore();
  const token = { id: `t-${id}`, x: gx * G, y: gy * G, width: 1, height: 1, disposition, uuid: `Scene.s.Token.t-${id}`, ...tokenFlags };
  const c = { id, name: id, isDefeated: false, actor, token, getFlag: () => undefined, toggleDefeated: vi.fn(async () => { c.isDefeated = true; }) };
  return c;
}

function setup(target, { gm = true } = {}) {
  const row = slice['Drain Soul'][0];
  const item = { ...structuredClone(row.item), id: 'ds1', slug: null, uuid: 'Actor.eater.Item.ds1', update: vi.fn(), toMessage: vi.fn(async () => {}) };
  const actor = {
    type: 'npc', uuid: 'Actor.eater', name: 'Eater', traits: new Set(), level: 12,
    items: [item], itemTypes: { action: [item], effect: [], melee: [] },
    system: { attributes: { hp: { value: 100, max: 100 } }, traits: { value: [] } },
    getCondition: () => null, ...flagStore(),
  };
  const token = { id: 't-eater', uuid: 'Scene.s.Token.t-eater', x: 5 * G, y: 5 * G, width: 1, height: 1, disposition: -1, getFlag: () => undefined };
  const eater = { id: 'eater', name: 'Soul Eater', isDefeated: false, actor, token, getFlag: () => undefined };
  const combat = {
    id: 'c', round: 1, turn: 0, combatants: [eater, target], getFlag: () => undefined, setFlag: vi.fn(),
    scene: { grid: { size: G, distance: 5 }, width: 30 * G, height: 30 * G, walls: { contents: [] }, tokens: [token, target.token] },
  };
  eater.parent = combat;
  return { combat, eater, item };
}

const cand = (targetId) => ({ type: 'npcSelf', itemId: 'ds1', family: 'dyingDrain', targetId });
const chat = () => globalThis.ChatMessage.create.mock.calls.map(([m]) => m);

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

describe('raiseDoomed (#1064)', () => {
  it('raises by the amount, one increase per step, and stops at the maximum', async () => {
    const t = victim('a', 6, 5, { doomed: 3 });
    expect(await raiseDoomed(t.actor, 3)).toBe(4);
    expect(t.actor.increaseCondition).toHaveBeenCalledTimes(1);
    const u = victim('b', 6, 5);
    expect(await raiseDoomed(u.actor, 2)).toBe(2);
    expect(u.actor.increaseCondition).toHaveBeenCalledTimes(2);
    expect(await raiseDoomed(u.actor, 0)).toBe(2);
  });
  it('lets an error propagate', async () => {
    await expect(raiseDoomed(victim('c', 6, 5, { rejectDoomed: true }).actor, 1)).rejects.toThrow('boom');
  });
});

describe('Drain Soul execution (#1064)', () => {
  it.each([
    ['criticalSuccess', 0], ['success', 1], ['failure', 2], ['criticalFailure', 3],
  ])('%s raises Doomed by %i', async (outcome, by) => {
    // dying 1 survives up to Doomed 2; use dying 1 / no prior doomed and check the value only
    const t = victim('pc', 6, 5, { dying: 1, outcome });
    const { combat, eater } = setup(t);
    const r = await executeNpcSelfCandidate(combat, eater, cand('pc'));
    expect(r).toMatchObject({ performed: true, degree: outcome, doomed: by });
    expect(t.actor.increaseCondition).toHaveBeenCalledTimes(by);
    expect(t.actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(t.actor.saves.will.roll.mock.calls[0][0].dc).toEqual({ value: 25 });
  });

  it('stacks on an existing Doomed: success on Doomed 1 ends at Doomed 2', async () => {
    const t = victim('pc', 6, 5, { dying: 1, doomed: 1, outcome: 'success' });
    const { combat, eater } = setup(t);
    expect(await executeNpcSelfCandidate(combat, eater, cand('pc'))).toMatchObject({ performed: true, doomed: 2 });
  });

  it('never exceeds the system maximum of 4', async () => {
    const t = victim('pc', 6, 5, { dying: 1, doomed: 3, outcome: 'criticalFailure' });
    const { combat, eater } = setup(t);
    const r = await executeNpcSelfCandidate(combat, eater, cand('pc'));
    expect(r.doomed).toBe(4);
    expect(t.actor.cond.doomed.value).toBe(4);
  });

  it('a target healed (no longer dying) aborts with nothing spent and no save rolled', async () => {
    const t = victim('pc', 6, 5, { dying: 2 });
    const { combat, eater, item } = setup(t);
    delete t.actor.cond.dying;
    expect(await executeNpcSelfCandidate(combat, eater, cand('pc'))).toEqual({ performed: false });
    expect(t.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
    expect(item.update).not.toHaveBeenCalled();
  });

  it('a non-adjacent target aborts', async () => {
    const t = victim('pc', 9, 5);
    const { combat, eater } = setup(t);
    expect(await executeNpcSelfCandidate(combat, eater, cand('pc'))).toEqual({ performed: false });
  });

  it('death by Doomed (dying 3 + Doomed 1): writes soulDrained on the token and actor, announces and whispers the GM', async () => {
    const t = victim('pc', 6, 5, { dying: 3, outcome: 'success' });
    const { combat, eater } = setup(t);
    const r = await executeNpcSelfCandidate(combat, eater, cand('pc'));
    expect(r).toMatchObject({ performed: true, doomed: 1, died: true });
    const expected = { by: 'eater', byUuid: 'Actor.eater', atWorldTime: NOW, restrictRank: 8, soulReturn: { feet: 100, seconds: 60 } };
    expect(t.token.store.soulDrained).toEqual(expected);
    expect(t.actor.store.soulDrained).toEqual(expected);
    expect(t.actor.toggleStatusEffect).toHaveBeenCalledWith('dead', { active: true, overlay: true });
    const msgs = globalThis.ChatMessage.create.mock.calls.map(([m]) => m);
    const pub = msgs.filter((m) => !m.whisper);
    const gm = msgs.filter((m) => m.whisper);
    expect(pub.some((m) => m.content.includes('pc') && m.content.includes('8th rank'))).toBe(true);
    expect(gm).toHaveLength(1);
    expect(gm[0].whisper).toEqual(['gm1']);
    expect(gm[0].content).toContain('8th rank');
  });

  it('death of an NPC goes through the defeat seam and lands in the corpse record', async () => {
    const t = victim('orc', 6, 5, { type: 'npc', disposition: -1, dying: 3, outcome: 'failure' });
    const { combat, eater } = setup(t);
    t.token.store.corpse = { diedAtWorldTime: NOW, name: 'orc' };
    const r = await executeNpcSelfCandidate(combat, eater, cand('orc'));
    expect(r).toMatchObject({ performed: true, died: true, doomed: 2 });
    expect(t.toggleDefeated).toHaveBeenCalled();
    expect(t.token.store.soulDrained).toMatchObject({ by: 'eater', restrictRank: 8 });
    expect(t.token.store.corpse.soulDrained).toMatchObject({ by: 'eater', restrictRank: 8 });
  });

  it('no death means no flags and no 8th-rank announcement', async () => {
    const t = victim('pc', 6, 5, { dying: 1, outcome: 'success' });
    const { combat, eater } = setup(t);
    const r = await executeNpcSelfCandidate(combat, eater, cand('pc'));
    expect(r.died).toBe(false);
    expect(t.token.store.soulDrained).toBeUndefined();
    expect(t.actor.store.soulDrained).toBeUndefined();
    expect(t.actor.toggleStatusEffect).not.toHaveBeenCalled();
    expect(chat().some((m) => String(m.content).includes('8th rank'))).toBe(false);
  });

  it('critical success changes nothing and writes no flags', async () => {
    const t = victim('pc', 6, 5, { dying: 3, outcome: 'criticalSuccess' });
    const { combat, eater } = setup(t);
    expect(await executeNpcSelfCandidate(combat, eater, cand('pc'))).toMatchObject({ performed: true, doomed: 0, died: false });
    expect(t.actor.increaseCondition).not.toHaveBeenCalled();
  });

  it('an increaseCondition rejection tells the GM and still reports the save', async () => {
    const t = victim('pc', 6, 5, { dying: 3, outcome: 'failure', rejectDoomed: true });
    const { combat, eater } = setup(t);
    const r = await executeNpcSelfCandidate(combat, eater, cand('pc'));
    expect(r).toMatchObject({ performed: true, degree: 'failure', died: false });
    expect(r.gmNote).toContain('Doomed');
    expect(r.text).toContain('failure');
    expect(t.token.store.soulDrained).toBeUndefined();
  });

  it('posts the usage card, spends no item frequency and costs nothing else', async () => {
    const t = victim('pc', 6, 5, { dying: 1, outcome: 'success' });
    const { combat, eater, item } = setup(t);
    await executeNpcSelfCandidate(combat, eater, cand('pc'));
    expect(item.toMessage).toHaveBeenCalledTimes(1);
    expect(item.update).not.toHaveBeenCalled();
  });
});
