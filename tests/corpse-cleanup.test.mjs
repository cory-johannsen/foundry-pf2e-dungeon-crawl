// tests/corpse-cleanup.test.mjs -- #902
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { isLootEmpty, corpseAbilitiesOf, isCorpseUsable, isRemovableCorpse } from '../scripts/corpse-cleanup.mjs';

const { entries: SLICE } = JSON.parse(readFileSync(new URL('./fixtures/npc-self-ability-slice.json', import.meta.url), 'utf8'));
const passives = JSON.parse(readFileSync(new URL('./fixtures/npc-brain-passives.json', import.meta.url), 'utf8'));
const MODULE = 'pf2e-dungeon-crawl';

const consumeFlesh = () => structuredClone(SLICE.find((e) => e.actor === 'Ghoul' && e.name === 'Consume Flesh').item);
const collectBrain = () => structuredClone(passives['jah-tohl']['Collect Brain']);

const lootActor = (items = [], coins = {}) => ({
  id: 'loot1', type: 'loot', items, inventory: { coins: { pp: 0, gp: 0, sp: 0, cp: 0, ...coins } },
});
const rec = (diedAtWorldTime, extra = {}) => ({ diedAtWorldTime, traits: [], consumedBy: [], ...extra });
const corpse = (record, actor = lootActor()) => ({
  id: 'c1', actor, getFlag: (m, k) => (m === MODULE && k === 'corpse' ? record : undefined),
});
const living = (items, id = 'g1') => ({ id, uuid: `Scene.s.Token.${id}`, actor: { uuid: `Actor.${id}`, items } });

describe('isLootEmpty', () => {
  it('is empty with no items and zero coins', () => expect(isLootEmpty(lootActor())).toBe(true));
  it('is not empty with a lootable item', () => expect(isLootEmpty(lootActor([{ type: 'weapon' }]))).toBe(false));
  it('is not empty with coins only', () => expect(isLootEmpty(lootActor([], { gp: 3 }))).toBe(false));
  it('ignores non-lootable items', () => expect(isLootEmpty(lootActor([{ type: 'effect' }, { type: 'melee' }]))).toBe(true));
  it('reads coins through toObject when present', () => {
    const a = lootActor();
    a.inventory.coins = { toObject: () => ({ gp: 1 }) };
    expect(isLootEmpty(a)).toBe(false);
  });
});

describe('corpseAbilitiesOf', () => {
  it('returns the 60 s window for Collect Brain', () => {
    const out = corpseAbilitiesOf({ items: [collectBrain()] });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ maxAgeSeconds: 60, oncePerCorpse: true });
  });
  it('returns the 3600 s window for Consume Flesh', () => {
    const out = corpseAbilitiesOf({ items: [consumeFlesh()] });
    expect(out[0]).toMatchObject({ slug: 'consume-flesh', maxAgeSeconds: 3600, oncePerCorpse: true });
  });
  it('is empty for unrelated items', () => {
    expect(corpseAbilitiesOf({ items: [{ type: 'melee', name: 'Fist', system: {} }] })).toEqual([]);
  });
});

describe('isCorpseUsable', () => {
  const token = corpse(rec(1000));
  it('is usable while a living creature window covers the age', () => {
    expect(isCorpseUsable(token, [living([consumeFlesh()])], 1000 + 3600)).toBe(true);
  });
  it('is not usable one second past the window', () => {
    expect(isCorpseUsable(token, [living([consumeFlesh()])], 1000 + 3601)).toBe(false);
  });
  it('is not usable when this eater already consumed it', () => {
    const t = corpse(rec(1000, { consumedBy: ['Scene.s.Token.g1:consume-flesh'] }));
    expect(isCorpseUsable(t, [living([consumeFlesh()])], 1100)).toBe(false);
  });
  it('is not usable with no capable creature', () => {
    expect(isCorpseUsable(token, [living([])], 1100)).toBe(false);
    expect(isCorpseUsable(token, [], 1100)).toBe(false);
  });
  it('is not usable when the clock is unreadable', () => {
    expect(isCorpseUsable(token, [living([consumeFlesh()])], undefined)).toBe(false);
  });
});

describe('isRemovableCorpse', () => {
  it('is removable when empty, recorded and unusable', () => {
    expect(isRemovableCorpse(corpse(rec(0)), [], 100)).toBe(true);
  });
  it('is kept while usable', () => {
    expect(isRemovableCorpse(corpse(rec(0)), [living([consumeFlesh()])], 100)).toBe(false);
  });
  it('never removes a party corpse', () => {
    expect(isRemovableCorpse(corpse(rec(0, { pc: true })), [], 100)).toBe(false);
  });
  it('never removes a token with no corpse record (prop)', () => {
    expect(isRemovableCorpse(corpse(undefined), [], 100)).toBe(false);
  });
  it('keeps a non-empty corpse', () => {
    expect(isRemovableCorpse(corpse(rec(0), lootActor([{ type: 'armor' }])), [], 100)).toBe(false);
  });
  it('skips a token whose actor is gone', () => {
    expect(isRemovableCorpse({ ...corpse(rec(0)), actor: null }, [], 100)).toBe(false);
  });
});

// ---- runtime half (Tasks 2 and 3) ----
import { vi, beforeEach, afterEach } from 'vitest';
import {
  CORPSE_CLEANUP_DELAY_MS, scheduleCorpseRecheck, removeCorpse, cancelPendingCorpseRechecks,
  livingSceneTokens, sweepEmptiedCorpses, handleCorpseLootChange,
} from '../scripts/corpse-cleanup.mjs';

function setGame({ gm = true, now = 0, party = [], viewed = null } = {}) {
  globalThis.game = {
    users: { activeGM: { isSelf: gm } },
    time: { worldTime: now },
    actors: { party: { members: party.map((id) => ({ id })) } },
    scenes: { viewed },
    canvas: { scene: viewed },
  };
}

function runtimeCorpse(id = 'c1', actor = lootActor(), record = rec(0)) {
  const order = [];
  const t = {
    ...corpse(record, actor), id,
    delete: vi.fn(async () => { order.push('token'); }),
  };
  t.order = order;
  return t;
}

describe('scheduleCorpseRecheck / removeCorpse (#902)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setGame();
    globalThis.Actor = { deleteDocuments: vi.fn(async () => {}) };
  });
  afterEach(() => {
    cancelPendingCorpseRechecks();
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete globalThis.game;
    delete globalThis.Actor;
  });
  const opts = { living: () => [], now: () => 100 };

  it('removes an emptied corpse after the delay, token before actor', async () => {
    const t = runtimeCorpse();
    globalThis.Actor.deleteDocuments.mockImplementation(async () => { t.order.push('actor'); });
    scheduleCorpseRecheck(t, opts);
    expect(t.delete).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(CORPSE_CLEANUP_DELAY_MS);
    expect(t.order).toEqual(['token', 'actor']);
    expect(globalThis.Actor.deleteDocuments).toHaveBeenCalledWith(['loot1']);
  });

  it('keeps a partly emptied corpse', async () => {
    const t = runtimeCorpse('c1', lootActor([{ type: 'weapon' }]));
    scheduleCorpseRecheck(t, opts);
    await vi.advanceTimersByTimeAsync(CORPSE_CLEANUP_DELAY_MS);
    expect(t.delete).not.toHaveBeenCalled();
  });

  it('loot re-added during the delay cancels removal', async () => {
    const t = runtimeCorpse();
    scheduleCorpseRecheck(t, opts);
    await vi.advanceTimersByTimeAsync(CORPSE_CLEANUP_DELAY_MS - 1000);
    t.actor.items.push({ type: 'armor' });
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.delete).not.toHaveBeenCalled();
  });

  it('three rapid calls delete once', async () => {
    const t = runtimeCorpse();
    scheduleCorpseRecheck(t, opts);
    scheduleCorpseRecheck(t, opts);
    scheduleCorpseRecheck(t, opts);
    await vi.advanceTimersByTimeAsync(CORPSE_CLEANUP_DELAY_MS * 2);
    expect(t.delete).toHaveBeenCalledTimes(1);
  });

  it('a non-active-GM client schedules nothing', async () => {
    setGame({ gm: false });
    const t = runtimeCorpse();
    scheduleCorpseRecheck(t, opts);
    await vi.advanceTimersByTimeAsync(CORPSE_CLEANUP_DELAY_MS * 2);
    expect(t.delete).not.toHaveBeenCalled();
  });

  it('a throwing token.delete logs and does not throw', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const t = runtimeCorpse();
    t.delete.mockRejectedValue(new Error('boom'));
    scheduleCorpseRecheck(t, opts);
    await vi.advanceTimersByTimeAsync(CORPSE_CLEANUP_DELAY_MS);
    expect(err).toHaveBeenCalled();
    expect(globalThis.Actor.deleteDocuments).not.toHaveBeenCalled();
    expect(await removeCorpse(t)).toBe(false);
  });

  it('cancelPendingCorpseRechecks stops a pending removal', async () => {
    const t = runtimeCorpse();
    scheduleCorpseRecheck(t, opts);
    cancelPendingCorpseRechecks();
    await vi.advanceTimersByTimeAsync(CORPSE_CLEANUP_DELAY_MS * 2);
    expect(t.delete).not.toHaveBeenCalled();
  });
});

describe('livingSceneTokens (#902)', () => {
  afterEach(() => { delete globalThis.game; });
  it('excludes party, defeated and corpse-record tokens', () => {
    setGame({ party: ['pc'] });
    const tok = (id, actorId, extra = {}) => ({ id, actor: { id: actorId }, getFlag: () => undefined, ...extra });
    const scene = { tokens: [
      tok('a', 'npc1'),
      tok('b', 'pc'),
      tok('c', 'npc2', { combatant: { isDefeated: true } }),
      tok('d', 'npc3', { getFlag: () => rec(0) }),
      { id: 'e', actor: null, getFlag: () => undefined },
    ] };
    expect(livingSceneTokens(scene).map((t) => t.id)).toEqual(['a']);
  });
});

describe('sweepEmptiedCorpses / handleCorpseLootChange (#902)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setGame({ now: 100 });
    globalThis.Actor = { deleteDocuments: vi.fn(async () => {}) };
  });
  afterEach(() => {
    cancelPendingCorpseRechecks();
    vi.useRealTimers();
    delete globalThis.game;
    delete globalThis.Actor;
  });
  const sceneOf = (tokens) => ({ tokens });

  it('removes an empty unusable corpse', async () => {
    const t = runtimeCorpse();
    expect(await sweepEmptiedCorpses(sceneOf([t]))).toBe(1);
    expect(t.delete).toHaveBeenCalled();
  });
  it('keeps a usable corpse', async () => {
    const t = runtimeCorpse();
    const eater = { ...living([consumeFlesh()]), getFlag: () => undefined };
    expect(await sweepEmptiedCorpses(sceneOf([t, eater]))).toBe(0);
    expect(t.delete).not.toHaveBeenCalled();
  });
  it('keeps a non-empty one, a PC corpse and a prop', async () => {
    const full = runtimeCorpse('f', lootActor([{ type: 'weapon' }]));
    const pc = runtimeCorpse('p', lootActor(), rec(0, { pc: true }));
    const prop = runtimeCorpse('r', lootActor(), null);
    expect(await sweepEmptiedCorpses(sceneOf([full, pc, prop]))).toBe(0);
  });
  it('does nothing on a non-GM client', async () => {
    setGame({ gm: false, now: 100 });
    const t = runtimeCorpse();
    expect(await sweepEmptiedCorpses(sceneOf([t]))).toBe(0);
  });
  it('handleCorpseLootChange schedules for a loot actor and ignores a character', async () => {
    const t = runtimeCorpse();
    setGame({ now: 100, viewed: sceneOf([t]) });
    handleCorpseLootChange({ id: 'loot1', type: 'character' });
    await vi.advanceTimersByTimeAsync(CORPSE_CLEANUP_DELAY_MS);
    expect(t.delete).not.toHaveBeenCalled();
    handleCorpseLootChange(t.actor);
    await vi.advanceTimersByTimeAsync(CORPSE_CLEANUP_DELAY_MS);
    expect(t.delete).toHaveBeenCalledTimes(1);
  });
});
