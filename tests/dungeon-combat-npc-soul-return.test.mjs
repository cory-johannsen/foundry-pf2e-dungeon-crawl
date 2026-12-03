// tests/dungeon-combat-npc-soul-return.test.mjs
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { returnDrainedSouls, applyDefeatIfReducedToZero } from '../scripts/dungeon-combat.mjs';

// #1064: souls return when the soul eater that drained them is slain nearby.
const MODULE = 'pf2e-dungeon-crawl';
const G = 100;
const NOW = 900_000;

function flagStore(initial = {}) {
  const store = { ...initial };
  return {
    store,
    getFlag: vi.fn((m, k) => (m === MODULE ? store[k] : undefined)),
    setFlag: vi.fn(async (m, k, v) => { if (m === MODULE) store[k] = v; }),
    unsetFlag: vi.fn(async (m, k) => { if (m === MODULE) delete store[k]; }),
  };
}

const drained = (by = 'eater', age = 10) => ({ by, byUuid: 'Actor.eater', atWorldTime: NOW - age, restrictRank: 8 });

/** A drained dead creature on the scene. */
function body(id, gx, gy, { type = 'character', flag = drained(), corpse } = {}) {
  const cond = { dying: { value: 3 }, doomed: { value: 1 } };
  const actor = {
    type, uuid: `Actor.${id}`, name: id,
    getCondition: (slug) => cond[slug] ?? null,
    decreaseCondition: vi.fn(async (slug) => { delete cond[slug]; }),
    increaseCondition: vi.fn(async (slug) => { cond[slug] = { value: (cond[slug]?.value ?? 0) + 1 }; }),
    toggleStatusEffect: vi.fn(async () => {}),
    update: vi.fn(async () => {}),
    cond,
    ...flagStore(flag ? { soulDrained: flag } : {}),
  };
  const token = {
    id: `t-${id}`, x: gx * G, y: gy * G, width: 1, height: 1, uuid: `Scene.s.Token.t-${id}`, actor,
    ...flagStore({ ...(flag ? { soulDrained: flag } : {}), ...(corpse ? { corpse } : {}) }),
  };
  const combatant = { id, name: id, isDefeated: true, actor, token, toggleDefeated: vi.fn(async () => { combatant.isDefeated = false; }), getFlag: () => undefined };
  return { combatant, token, actor };
}

function setup(bodies, { eaterAt = [10, 0] } = {}) {
  const actor = { type: 'npc', uuid: 'Actor.eater', name: 'Eater', ...flagStore() };
  const token = { id: 't-eater', x: eaterAt[0] * G, y: eaterAt[1] * G, width: 1, height: 1, uuid: 'Scene.s.Token.t-eater', getFlag: () => undefined };
  const eater = { id: 'eater', name: 'Soul Eater', isDefeated: true, actor, token, getFlag: () => undefined };
  const combat = {
    id: 'c', round: 1, combatants: [eater, ...bodies.map((b) => b.combatant)], getFlag: () => undefined,
    scene: { grid: { size: G, distance: 5 }, tokens: [token, ...bodies.map((b) => b.token)] },
  };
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
afterEach(() => { vi.restoreAllMocks(); });

describe('returnDrainedSouls (#1064)', () => {
  it('restores a PC to unconscious and dying 1 without Doomed, clears the flag and announces', async () => {
    const pc = body('pc', 12, 0);
    const { combat, eater } = setup([pc]);
    const restored = await returnDrainedSouls(combat, eater);
    expect(restored).toEqual(['pc']);
    expect(pc.actor.toggleStatusEffect).toHaveBeenCalledWith('dead', { active: false, overlay: true });
    expect(pc.actor.cond.doomed).toBeUndefined();
    expect(pc.actor.cond.dying).toEqual({ value: 1 });
    expect(pc.actor.cond.unconscious).toBeDefined();
    expect(pc.token.store.soulDrained).toBeUndefined();
    expect(pc.actor.store.soulDrained).toBeUndefined();
    expect(globalThis.ChatMessage.create.mock.calls.map(([m]) => m.content).join(' ')).toContain('pc');
  });

  it('restores an NPC through toggleDefeated and drops its corpse record', async () => {
    const orc = body('orc', 11, 0, { type: 'npc', corpse: { diedAtWorldTime: NOW - 10, name: 'orc' } });
    const { combat, eater } = setup([orc]);
    expect(await returnDrainedSouls(combat, eater)).toEqual(['orc']);
    expect(orc.combatant.toggleDefeated).toHaveBeenCalledWith({ to: false });
    expect(orc.token.store.corpse).toBeUndefined();
    expect(orc.actor.cond.dying).toEqual({ value: 1 });
    expect(orc.actor.cond.doomed).toBeUndefined();
  });

  it('skips one dead 61 s, one beyond 100 ft and another soul eater\'s victim, restoring the rest', async () => {
    const ok = body('ok', 12, 0);
    const old = body('old', 12, 1, { flag: drained('eater', 61) });
    const far = body('far', 40, 0);
    const other = body('other', 12, 2, { flag: drained('someone-else') });
    const { combat, eater } = setup([old, far, other, ok]);
    expect(await returnDrainedSouls(combat, eater)).toEqual(['ok']);
    for (const b of [old, far, other]) expect(b.actor.toggleStatusEffect).not.toHaveBeenCalled();
    expect(old.token.store.soulDrained).toBeDefined();
  });

  it('a token that failed to restore does not stop the others', async () => {
    const bad = body('bad', 11, 0);
    bad.actor.toggleStatusEffect = vi.fn(async () => { throw new Error('nope'); });
    const good = body('good', 12, 0);
    const { combat, eater } = setup([bad, good]);
    expect(await returnDrainedSouls(combat, eater)).toEqual(['good']);
  });

  it('a token no longer on the scene is skipped', async () => {
    const gone = body('gone', 12, 0);
    const { combat, eater } = setup([gone]);
    combat.scene.tokens = combat.scene.tokens.filter((t) => t.id !== gone.token.id);
    expect(await returnDrainedSouls(combat, eater)).toEqual([]);
  });

  it('the guard flag prevents a second pass', async () => {
    const pc = body('pc', 12, 0);
    const { combat, eater, actor } = setup([pc]);
    expect(await returnDrainedSouls(combat, eater)).toEqual(['pc']);
    expect(actor.store.soulReturnDone).toBe(true);
    pc.token.store.soulDrained = drained();
    expect(await returnDrainedSouls(combat, eater)).toEqual([]);
  });

  it('is run by the defeat seam when the soul eater drops to 0 HP', async () => {
    const pc = body('pc', 12, 0);
    const { combat, eater } = setup([pc]);
    eater.isDefeated = false;
    eater.actor.system = { attributes: { hp: { value: 0, max: 100 } }, traits: { value: [] } };
    eater.actor.traits = new Set();
    eater.toggleDefeated = vi.fn(async () => { eater.isDefeated = true; });
    await applyDefeatIfReducedToZero(eater);
    expect(pc.actor.cond.dying).toEqual({ value: 1 });
  });
});
