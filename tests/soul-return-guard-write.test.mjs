// #4319: returnDrainedSouls ran for EVERY defeated NPC and wrote its guard flag first; on an unlinked token already removed by the combat-end cleanup that write
// failed ("... does not exist in the EmbeddedCollection collection": a console.warn plus a database console.error) on every normal combat end.
// The flag is now written only when there is something to return, and never to a token that is gone.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { returnDrainedSouls } from '../scripts/dungeon-combat.mjs';

const MODULE = 'pf2e-dungeon-crawl';
const G = 100;
const NOW = 900_000;
const flagStore = (initial = {}) => {
  const store = { ...initial };
  return { store, getFlag: vi.fn((m, k) => (m === MODULE ? store[k] : undefined)), setFlag: vi.fn(async (m, k, v) => { if (m === MODULE) store[k] = v; }), unsetFlag: vi.fn(async (m, k) => { if (m === MODULE) delete store[k]; }) };
};
const drained = { by: 'eater', byUuid: 'Actor.eater', atWorldTime: NOW - 10, restrictRank: 8 };
/** LIVE shape: scene.tokens is a Collection (get/has/iterator), documents carry flags AND getFlag/setFlag. */
const coll = (items) => ({ contents: items, get: (id) => items.find((i) => i.id === id), has: (id) => items.some((i) => i.id === id), [Symbol.iterator]: () => items[Symbol.iterator]() });
function body(id, gx) {
  const cond = { dying: { value: 3 }, doomed: { value: 1 } };
  const actor = { type: 'character', uuid: `Actor.${id}`, name: id, getCondition: (s) => cond[s] ?? null, decreaseCondition: vi.fn(async (s) => { delete cond[s]; }), increaseCondition: vi.fn(async (s) => { cond[s] = { value: 1 }; }), toggleStatusEffect: vi.fn(async () => {}), update: vi.fn(async () => {}), cond, ...flagStore({ soulDrained: drained }) };
  const token = { id: `t-${id}`, x: gx * G, y: 0, width: 1, height: 1, uuid: `Scene.s.Token.t-${id}`, actor, ...flagStore({ soulDrained: drained }) };
  const combatant = { id, name: id, isDefeated: true, actor, token, toggleDefeated: vi.fn(async () => {}), getFlag: () => undefined };
  return { combatant, token, actor };
}
function setup(bodies, { eaterOnScene = true } = {}) {
  const actor = { type: 'npc', uuid: 'Actor.eater', name: 'Eater', ...flagStore() };
  const token = { id: 't-eater', x: 10 * G, y: 0, width: 1, height: 1, uuid: 'Scene.s.Token.t-eater', getFlag: () => undefined };
  const eater = { id: 'eater', name: 'Soul Eater', isDefeated: true, actor, token, getFlag: () => undefined };
  const tokens = [...(eaterOnScene ? [token] : []), ...bodies.map((b) => b.token)];
  const combat = { id: 'c', round: 1, combatants: [eater, ...bodies.map((b) => b.combatant)], getFlag: () => undefined, scene: { grid: { size: G, distance: 5 }, tokens: coll(tokens) } };
  eater.parent = combat;
  return { combat, eater, actor };
}
beforeEach(() => {
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: vi.fn(() => []) };
  globalThis.game = { messages: { contents: [] }, time: { worldTime: NOW }, users: { activeGM: { isSelf: true } } };
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('returnDrainedSouls writes its guard flag only when it has something to return (#4319)', () => {
  it('no drained creature: no write at all and no log line', async () => {
    const { combat, eater, actor } = setup([]);
    expect(await returnDrainedSouls(combat, eater)).toEqual([]);
    expect(actor.setFlag).not.toHaveBeenCalled();
    expect(console.warn).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
  });
  it('a plain defeated NPC with only undrained neighbours writes nothing', async () => {
    const other = body('other', 12);
    delete other.token.store.soulDrained; delete other.actor.store.soulDrained;
    const { combat, eater, actor } = setup([other]);
    await returnDrainedSouls(combat, eater);
    expect(actor.setFlag).not.toHaveBeenCalled();
  });
  it('a real return still works: the drained creature comes back, the flag is written once, the second pass is a no-op', async () => {
    const pc = body('pc', 12);
    const { combat, eater, actor } = setup([pc]);
    expect(await returnDrainedSouls(combat, eater)).toEqual(['pc']);
    expect(actor.setFlag).toHaveBeenCalledTimes(1);
    expect(actor.store.soulReturnDone).toBe(true);
    expect(pc.actor.toggleStatusEffect).toHaveBeenCalledWith('dead', { active: false, overlay: true });
    pc.token.store.soulDrained = drained;
    expect(await returnDrainedSouls(combat, eater)).toEqual([]);
  });
  it('the soul eater token already removed from the scene: no write, one log line, nothing returned', async () => {
    const pc = body('pc', 12);
    const { combat, eater, actor } = setup([pc], { eaterOnScene: false });
    expect(await returnDrainedSouls(combat, eater)).toEqual([]);
    expect(actor.setFlag).not.toHaveBeenCalled();
    expect(console.warn.mock.calls.length + console.error.mock.calls.length).toBeLessThanOrEqual(1);
    expect(pc.actor.toggleStatusEffect).not.toHaveBeenCalled();
  });
  it('a failing flag write is still logged once and the return carries on (existing behaviour)', async () => {
    const pc = body('pc', 12);
    const { combat, eater, actor } = setup([pc]);
    actor.setFlag = vi.fn(async () => { throw new Error('boom'); });
    expect(await returnDrainedSouls(combat, eater)).toEqual(['pc']);
    expect(console.warn).toHaveBeenCalledTimes(1);
  });
});
